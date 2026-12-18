# ESP-IDF

The firmware is built with [ESP-IDF](https://docs.espressif.com/projects/esp-idf/en/stable/esp32s3/get-started/),
Espressif's framework for the ESP32-S3, v6.1 or later. The first build downloads cJSON and Expat from the
[component registry](https://components.espressif.com) into `firmware/managed_components/`.

## Install it

Install the tools that ESP-IDF needs. On macOS, with [Homebrew](https://brew.sh):

```sh
brew install cmake ninja dfu-util python3
```

On Debian or Ubuntu:

```sh
sudo apt-get install git wget flex bison gperf python3 python3-pip python3-venv cmake ninja-build ccache libffi-dev \
  libssl-dev dfu-util libusb-1.0-0
```

Then get ESP-IDF, and install its tools for the ESP32-S3:

```sh
mkdir -p ~/esp
cd ~/esp
git clone -b release/v6.1 --recursive https://github.com/espressif/esp-idf.git
cd esp-idf
./install.sh esp32s3
```

Espressif's guide describes other ways, such as its installers and its editor extensions.

## Use it

Each new shell needs ESP-IDF loaded before `idf.py` runs:

```sh
. ~/esp/esp-idf/export.sh
```

Then, in `firmware/`, set the target once, and build:

```sh
idf.py set-target esp32s3
idf.py build
```

`idf.py set-target` writes `firmware/sdkconfig` from `firmware/sdkconfig.defaults`. Run it again after
`sdkconfig.defaults` changes, or remove `firmware/sdkconfig` and `firmware/build` to start over.

## The serial port

The CrowPanel's USB-C port reaches the ESP32-S3 through a CH340, a USB serial chip. `idf.py flash` and `idf.py monitor`
find its port by themselves, or take it with `-p`:

```sh
idf.py -p /dev/cu.usbserial-XXXX flash monitor   # macOS
idf.py -p /dev/ttyUSB0 flash monitor             # Linux
```

- Recent macOS has a driver for the CH340. Its port is `/dev/cu.usbserial-*` or `/dev/cu.wchusbserial-*`.
- On Linux, the port is `/dev/ttyUSB*`, which the user needs to be in the `dialout` group to open.
- When the port does not appear, try another cable, since some carry power only.
- When the device does not answer, hold its BOOT button while pressing RESET, which starts its ROM's loader.
- Only one program can open the port at a time. Quit `idf.py monitor` before the web app writes firmware or sets the
  device up over USB.
