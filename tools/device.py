#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["bleak==3.1.0", "esptool==5.7.0", "pyserial==3.5"]
# ///
"""Set up a CrowPanel dashboard over USB or Bluetooth LE, and write its firmware over USB.

The setup takes a device in setup mode: one with no settings, or one that was reset with Exit held, or whose Exit was
held for 2 seconds. Without --usb or --port, it goes over Bluetooth LE.

Examples:
    ./device.py ports
    ./device.py scan
    ./device.py status --usb
    ./device.py set --ssid MyNetwork --server http://192.168.1.10:5183 --usb
    ./device.py server https://example.workers.dev --device CrowPanel-1A2B
    ./device.py flash --server http://192.168.1.10:5183
    ./device.py flash --build ../firmware/build --port /dev/cu.usbserial-XXXX
"""

import argparse
import asyncio
import getpass
import hashlib
import json
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Self

import esptool
import serial
from bleak import BleakClient, BleakScanner
from bleak.backends.device import BLEDevice
from serial.tools import list_ports

DEFAULT_SERVER = "http://localhost:5183"
DEFAULT_BUILD = Path(__file__).resolve().parent.parent / "firmware" / "build"

APPLY_TIMEOUT_SECONDS = 60

# The CH340 that the board's USB-C port reaches UART0 through.
CH340_VENDOR_ID = 0x1A86
BAUD_RATE = 115200
FLASH_BAUD_RATE = 460800
ANSWER_PREFIX = "setup: "
ANSWER_TIMEOUT_SECONDS = 2
# NOTE: The firmware reports its status over USB only when asked, so it is asked while the device connects to Wi-Fi.
# The device restarts 2 seconds after it connects, which leaves time for a few answers.
STATUS_INTERVAL_SECONDS = 0.5

# esp_app_desc_t in the app's image: after the image's header (24 bytes) and its first segment's header (8 bytes).
APP_DESCRIPTION_OFFSET = 32
APP_DESCRIPTION_MAGIC = 0xABCD5432
APP_DESCRIPTION_VERSION = 16
APP_DESCRIPTION_ELF_SHA256 = 144


def characteristic_uuid(short_id: int) -> str:
    return f"167d{short_id:04x}-54d0-40a8-a1ec-10888bb2fb57"


SERVICE_UUID = characteristic_uuid(0x01)
SSID_UUID = characteristic_uuid(0x02)
PASSWORD_UUID = characteristic_uuid(0x03)
SERVER_URL_UUID = characteristic_uuid(0x04)
COMMAND_UUID = characteristic_uuid(0x05)
STATUS_UUID = characteristic_uuid(0x06)


@dataclass
class Settings:
    """What a setup changes. None keeps the device's value."""

    ssid: str | None = None
    password: str | None = None
    server_url: str | None = None


class NoAnswerError(Exception):
    """The device did not answer, since it is not in setup mode, or has no firmware that answers."""


def print_state(status: dict) -> None:
    print(f"  {status['state']}")


def report_connected(name: str, status: dict) -> None:
    if status["state"] != "connected":
        sys.exit("The device could not connect to Wi-Fi. Check the network name and password.")
    print(f"Connected. {name} has IP address {status['ip']} and is restarting.")


# USB


def find_port(port: str | None) -> str:
    if port is not None:
        return port
    ports = [info.device for info in list_ports.comports() if info.vid == CH340_VENDOR_ID]
    if not ports:
        sys.exit("No device found over USB. Connect it with a USB-C cable that carries data.")
    if len(ports) > 1:
        sys.exit(f"Multiple devices found over USB ({', '.join(ports)}). Pick one with --port.")
    return ports[0]


class SetupConsole:
    """The serial console of the firmware in setup mode (see firmware/main/provisioning.h).

    Each command is a line, and each answer is a line that starts with "setup: ", between the lines of the log.
    """

    def __init__(self, port: str):
        # NOTE: pyserial asserts DTR and RTS as it opens the port, as the browser does. The board's reset circuit
        # resets the chip only when one of them is asserted without the other, so they are left as they are.
        self.serial = serial.Serial(port, BAUD_RATE, timeout=0.1)
        self.buffer = b""

    def close(self) -> None:
        self.serial.close()

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_) -> None:
        self.close()

    def command(self, line: str) -> str:
        self.serial.write(f"{line}\n".encode())
        answer = self.answer(time.monotonic() + ANSWER_TIMEOUT_SECONDS)
        if answer.startswith("error"):
            sys.exit(f"The device refused it: {answer.removeprefix('error').strip()}")
        return answer

    def status(self) -> dict:
        answer = self.command("setup status")
        if not answer.startswith("status "):
            sys.exit(f"The device answered: {answer}")
        return json.loads(answer.removeprefix("status "))

    def wait_status(self, wait_seconds: float) -> dict:
        """Asks for the status until the device answers or wait_seconds pass, such as while it starts."""
        deadline = time.monotonic() + wait_seconds
        while True:
            try:
                return self.status()
            except NoAnswerError:
                if time.monotonic() >= deadline:
                    raise

    def answer(self, deadline: float) -> str:
        """The next answer, skipping the lines of the log."""
        while True:
            line, newline, rest = self.buffer.partition(b"\n")
            if newline:
                self.buffer = rest
                text = line.decode(errors="replace").strip()
                if text.startswith(ANSWER_PREFIX):
                    return text.removeprefix(ANSWER_PREFIX)
                continue
            if time.monotonic() >= deadline:
                raise NoAnswerError("The device did not answer.")
            self.buffer += self.serial.read(self.serial.in_waiting or 1)


def open_setup_console(port: str, wait_seconds: float) -> tuple[SetupConsole, dict]:
    setup_console = SetupConsole(port)
    try:
        return setup_console, setup_console.wait_status(wait_seconds)
    except NoAnswerError:
        setup_console.close()
        sys.exit(
            "The device did not answer over USB. Hold Exit for 2 seconds, or reset it with Exit held, to enter "
            "setup mode. A device with no firmware needs `flash` first."
        )


def usb_status(port: str, wait_seconds: float) -> dict:
    setup_console, status = open_setup_console(port, wait_seconds)
    setup_console.close()
    return status


def usb_apply(port: str, wait_seconds: float, settings: Settings) -> None:
    setup_console, status = open_setup_console(port, wait_seconds)
    with setup_console:
        print(f"Connecting {status['name']} to Wi-Fi...")
        if settings.ssid is not None:
            setup_console.command(f"setup ssid {settings.ssid.encode().hex()}")
        if settings.password is not None:
            setup_console.command(f"setup password {settings.password.encode().hex()}".rstrip())
        if settings.server_url is not None:
            setup_console.command(f"setup server {settings.server_url.encode().hex()}")
        setup_console.command("setup apply")
        # NOTE: The status of an earlier failure stays until the device starts connecting with these settings.
        is_started = status["state"] != "failed"
        deadline = time.monotonic() + APPLY_TIMEOUT_SECONDS
        while time.monotonic() < deadline:
            time.sleep(STATUS_INTERVAL_SECONDS)
            status = setup_console.status()
            if status["state"] == "connecting":
                is_started = True
            if is_started and status["state"] in ("connected", "failed"):
                report_connected(status["name"], status)
                return
    sys.exit("Timed out waiting for the device to connect.")


# Bluetooth LE


async def scan(timeout: float) -> list[BLEDevice]:
    found = await BleakScanner.discover(timeout=timeout, service_uuids=[SERVICE_UUID], return_adv=True)
    devices = [device for device, advertisement in found.values() if SERVICE_UUID in advertisement.service_uuids]
    return sorted(devices, key=lambda device: device.name or "")


async def find_device(name: str | None, timeout: float) -> BLEDevice:
    devices = await scan(timeout)
    if name is not None:
        devices = [device for device in devices if device.name == name]
    if not devices:
        sys.exit(
            "No device found over Bluetooth. Hold Exit for 2 seconds, or reset it with Exit held, to enter setup mode."
        )
    if len(devices) > 1:
        names = ", ".join(device.name or device.address for device in devices)
        sys.exit(f"Multiple devices found ({names}). Pick one with --device.")
    return devices[0]


async def bluetooth_status(name: str | None, timeout: float) -> dict:
    device = await find_device(name, timeout)
    async with BleakClient(device) as client:
        status = json.loads(await client.read_gatt_char(STATUS_UUID))
        status["name"] = device.name
        status["ssid"] = (await client.read_gatt_char(SSID_UUID)).decode()
        status["serverUrl"] = (await client.read_gatt_char(SERVER_URL_UUID)).decode()
        return status


async def bluetooth_apply(name: str | None, timeout: float, settings: Settings) -> None:
    device = await find_device(name, timeout)
    print(f"Connecting to {device.name}...")
    async with BleakClient(device) as client:
        result: asyncio.Future[dict] = asyncio.get_running_loop().create_future()

        def handle_status(_, data: bytearray) -> None:
            status = json.loads(data)
            print_state(status)
            if status["state"] in ("connected", "failed") and not result.done():
                result.set_result(status)

        await client.start_notify(STATUS_UUID, handle_status)
        values = {SSID_UUID: settings.ssid, PASSWORD_UUID: settings.password, SERVER_URL_UUID: settings.server_url}
        for uuid, value in values.items():
            if value is not None:
                await client.write_gatt_char(uuid, value.encode(), response=True)
        await client.write_gatt_char(COMMAND_UUID, b"apply", response=True)
        try:
            status = await asyncio.wait_for(result, timeout=APPLY_TIMEOUT_SECONDS)
        except TimeoutError:
            sys.exit("Timed out waiting for the device to connect.")
    report_connected(device.name or device.address, status)


# Firmware


@dataclass
class FirmwareImage:
    offset: int
    name: str
    data: bytes


@dataclass
class Firmware:
    version: str
    app_sha256: str
    images: list[FirmwareImage]


def read_app_description(app: bytes) -> tuple[str, str]:
    """The version and the SHA-256 of the ELF in the app's image."""
    (magic,) = struct.unpack_from("<I", app, APP_DESCRIPTION_OFFSET)
    if magic != APP_DESCRIPTION_MAGIC:
        sys.exit("The app's image has no app description.")
    version = app[APP_DESCRIPTION_OFFSET + APP_DESCRIPTION_VERSION :][:32].split(b"\0")[0].decode()
    sha256 = app[APP_DESCRIPTION_OFFSET + APP_DESCRIPTION_ELF_SHA256 :][:32].hex()
    return version, sha256


def read_build(build: Path) -> Firmware:
    flasher_args = json.loads((build / "flasher_args.json").read_text())
    images = [
        FirmwareImage(int(offset, 16), Path(file).name, (build / file).read_bytes())
        for offset, file in flasher_args["flash_files"].items()
    ]
    version, app_sha256 = read_app_description((build / flasher_args["app"]["file"]).read_bytes())
    return Firmware(version, app_sha256, images)


def access_token(server: str) -> str:
    def token() -> str:
        return subprocess.run(
            ["cloudflared", "access", "token", f"-app={server}"], check=True, capture_output=True, text=True
        ).stdout.strip()

    try:
        return token()
    except subprocess.CalledProcessError:
        # NOTE: There is no token until someone signs in, which login does in the browser.
        print(f"Signing in to Cloudflare Access for {server} in the browser...")
        subprocess.run(["cloudflared", "access", "login", server], check=True, capture_output=True)
        return token()


def fetch_release(server: str, release_id: str | None, headers: dict[str, str]) -> Firmware:
    def fetch(path: str) -> bytes:
        request = urllib.request.Request(server.rstrip("/") + path, headers=headers)
        try:
            with urllib.request.urlopen(request) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            sys.exit(f"{server} answered {error.code} for {path}.")
        except urllib.error.URLError as error:
            sys.exit(f"Could not reach {server}: {error.reason}")

    if release_id is None:
        releases = json.loads(fetch("/api/firmware?pageSize=1"))["items"]
        if not releases:
            sys.exit(f"{server} has no firmware releases. Publish one with `npm run release:firmware`.")
        release = releases[0]
    else:
        release = json.loads(fetch(f"/api/firmware/{release_id}"))
    images = []
    for part in release["parts"]:
        data = fetch(f"/api/firmware/{release['id']}/parts/{part['name']}")
        if hashlib.sha256(data).hexdigest() != part["sha256"]:
            sys.exit(f"{part['name']} does not match its SHA-256.")
        images.append(FirmwareImage(part["offset"], part["name"], data))
    return Firmware(release["version"], release["appSha256"], images)


def write_firmware(port: str, firmware: Firmware, build_directory: Path) -> None:
    arguments = ["--chip", "esp32s3", "--port", port, "--baud", str(FLASH_BAUD_RATE), "write-flash"]
    for image in sorted(firmware.images, key=lambda image: image.offset):
        path = build_directory / image.name
        path.write_bytes(image.data)
        arguments += [hex(image.offset), str(path)]
        print(f"{hex(image.offset):<8} {image.name}")
    esptool.main(arguments)


# Commands


def require_device_or_usb(arguments: argparse.Namespace) -> None:
    if arguments.device is not None and arguments.usb:
        sys.exit("Pick either --device for Bluetooth, or --usb or --port for USB.")


def setup_runner(arguments: argparse.Namespace) -> Callable[[Settings], None]:
    require_device_or_usb(arguments)
    if arguments.usb:
        port = find_port(arguments.port)
        return lambda settings: usb_apply(port, arguments.wait, settings)
    return lambda settings: asyncio.run(bluetooth_apply(arguments.device, arguments.timeout, settings))


def command_ports(arguments: argparse.Namespace) -> None:
    ports = [info for info in list_ports.comports() if arguments.all or info.vid == CH340_VENDOR_ID]
    if not ports:
        print("No devices found over USB.")
    for info in ports:
        print(f"{info.device}\t{info.description}")


def command_scan(arguments: argparse.Namespace) -> None:
    devices = asyncio.run(scan(arguments.timeout))
    if not devices:
        print("No devices found over Bluetooth.")
    for device in devices:
        print(f"{device.name}\t{device.address}")


def command_status(arguments: argparse.Namespace) -> None:
    require_device_or_usb(arguments)
    if arguments.usb:
        status = usb_status(find_port(arguments.port), arguments.wait)
    else:
        status = asyncio.run(bluetooth_status(arguments.device, arguments.timeout))
    print(json.dumps(status, indent=2, ensure_ascii=False))


def command_set(arguments: argparse.Namespace) -> None:
    apply = setup_runner(arguments)
    password = arguments.password
    if password is None:
        password = getpass.getpass(f"Password for {arguments.ssid} (empty to keep the saved one): ") or None
    apply(Settings(ssid=arguments.ssid, password=password, server_url=arguments.server))


def command_server(arguments: argparse.Namespace) -> None:
    setup_runner(arguments)(Settings(server_url=arguments.url))


def command_flash(arguments: argparse.Namespace) -> None:
    if arguments.build is not None:
        firmware = read_build(arguments.build)
        print(f"Build {firmware.version} ({firmware.app_sha256[:12]}...) in {arguments.build}")
    else:
        headers = {"cf-access-token": access_token(arguments.server)} if arguments.access else {}
        firmware = fetch_release(arguments.server, arguments.release, headers)
        print(f"Release {firmware.version} ({firmware.app_sha256[:12]}...) from {arguments.server}")

    port = find_port(arguments.port)
    if not arguments.force:
        try:
            setup_console = SetupConsole(port)
            with setup_console:
                status = setup_console.wait_status(0)
            if status.get("appSha256") == firmware.app_sha256:
                print(f"{status['name']} already runs it. Write it again with --force.")
                return
            print(f"{status['name']} runs {status.get('version') or 'another build'}.")
        except NoAnswerError:
            pass

    with tempfile.TemporaryDirectory() as directory:
        write_firmware(port, firmware, Path(directory))
    print("Written. The device restarts, and enters setup mode when it has no settings.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    subparsers = parser.add_subparsers(dest="command", required=True)

    ports_parser = subparsers.add_parser("ports", help="list devices connected over USB")
    ports_parser.add_argument("--all", action="store_true", help="list every serial port")

    bluetooth = argparse.ArgumentParser(add_help=False)
    bluetooth.add_argument("--timeout", type=float, default=5.0, help="Bluetooth scan timeout in seconds")

    subparsers.add_parser("scan", parents=[bluetooth], help="list devices in setup mode over Bluetooth")

    setup = argparse.ArgumentParser(add_help=False, parents=[bluetooth])
    setup.add_argument("--device", help="Bluetooth: the device's name, such as CrowPanel-1A2B")
    setup.add_argument("--usb", action="store_true", help="over USB, with the one device connected")
    setup.add_argument("--port", help="over USB, with the device on this serial port")
    setup.add_argument("--wait", type=float, default=3.0, help="USB: seconds to wait for the device to answer")

    subparsers.add_parser("status", parents=[setup], help="show the device's status, settings, and firmware")

    set_parser = subparsers.add_parser("set", parents=[setup], help="set up Wi-Fi and the server URL")
    set_parser.add_argument("--ssid", required=True)
    set_parser.add_argument("--password", help='asked for when omitted, and "" for an open network')
    set_parser.add_argument("--server", help="the server's URL, such as http://192.168.1.10:5183")

    server_parser = subparsers.add_parser("server", parents=[setup], help="change only the server URL")
    server_parser.add_argument("url", help="the server's URL, such as https://example.workers.dev")

    flash_parser = subparsers.add_parser("flash", help="write the firmware over USB")
    flash_parser.add_argument("--port", help="the device's serial port, when more than one is connected")
    flash_parser.add_argument("--server", default=DEFAULT_SERVER, help=f"the server of the release ({DEFAULT_SERVER})")
    flash_parser.add_argument("--release", help="the release's ID, instead of the latest one")
    flash_parser.add_argument("--access", action="store_true", help="sign in to Cloudflare Access with cloudflared")
    flash_parser.add_argument(
        "--build", type=Path, nargs="?", const=DEFAULT_BUILD, help="write a build instead, firmware/build by default"
    )
    flash_parser.add_argument("--force", action="store_true", help="write it even when the device already runs it")

    arguments = parser.parse_args()
    if getattr(arguments, "port", None) is not None:
        arguments.usb = True
    commands = {
        "ports": command_ports,
        "scan": command_scan,
        "status": command_status,
        "set": command_set,
        "server": command_server,
        "flash": command_flash,
    }
    commands[arguments.command](arguments)


if __name__ == "__main__":
    main()
