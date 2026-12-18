# Devices

A device needs the firmware, a Wi-Fi network, and the URL of the server, and then pairs with the web app.

## Setup mode

The device enters setup mode when it has no Wi-Fi or server URL, when it starts with Exit held, or when Exit is held
for 2 seconds. The display then shows its name, such as `CrowPanel-1A2B`. The device saves the settings and restarts
once it connects to Wi-Fi. When it was set up before, Exit cancels the setup.

## Add device

**Add device** on the Devices page sets a device up in steps. It needs Chrome or Edge, on HTTPS or localhost.

1. **Connect**: Over USB (Web Serial), with the device connected by a USB-C cable, or over Bluetooth (Web Bluetooth).
2. **Firmware**: Over USB only. The device tells which build it runs, and the latest release is offered when it runs
   another. A device that does not answer, such as a new one with no firmware, can have the latest release installed,
   and then starts in setup mode.
3. **Wi-Fi**: The network, its password, and the server URL. A device cannot reach localhost, so when the web app is on
   localhost, enter this computer's address on the network. The browser offers the next device the same URL, and
   `VITE_DEVICE_SERVER_URL` sets the one that it offers first.
4. **Pair**: Once the device connects to Wi-Fi, the web app pairs it.

## Pair with code

A device that is set up with the server's URL but not paired, such as one that was forgotten in the web app, shows a
six-digit code. **Pair with code** on the Devices page pairs it.

## Set it up from a terminal

`tools/device.py` does the same from a terminal on macOS or Linux, with [uv](https://docs.astral.sh/uv/), which installs
what it needs. It sets a device up over USB with `--usb`, or `--port` to pick its serial port, and over Bluetooth
otherwise, with `--device` to pick its name. Then pair the device by the code that it shows.

```sh
tools/device.py ports                                                           # Devices connected over USB
tools/device.py scan                                                            # Devices in setup mode over Bluetooth
tools/device.py flash --server http://192.168.1.10:5183                         # Writes the latest release over USB
tools/device.py set --ssid MyNetwork --server http://192.168.1.10:5183 --usb    # Asks for the password
tools/device.py server https://example.workers.dev --device CrowPanel-1A2B      # Changes only the server URL
tools/device.py status --usb
```

`flash` writes the latest release of the server, `--release` another one, or `--build` a build, such as
`firmware/build`. It skips a device that already runs it, unless `--force` is given, and takes `--access` for a server
behind Cloudflare Access. An empty password keeps the one that the device saved.

## How the setup works

In setup mode, the firmware takes the same settings in two ways, which `firmware/main/provisioning.h` describes:

- A Bluetooth LE GATT service, with a characteristic for each setting, a command, and a status that it notifies.
- A serial console on UART0, which the USB-C port reaches through a CH340. Each command is a line, such as
  `setup ssid <hex>`, and each answer is a line that starts with `setup: `, between the lines of the log. Values are in
  hexadecimal UTF-8. Its status also has the firmware's version and the SHA-256 of its ELF.

Once it is set up, the device fetches `GET /api/device/<device ID>/screen` from the server. A device that the server
has not seen gets the pairing code to show.
