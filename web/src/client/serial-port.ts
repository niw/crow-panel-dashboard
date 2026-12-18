// The serial port of a CrowPanel over Web Serial, which adding a device and writing its firmware use.

// NOTE: The CrowPanel's USB-C port goes through a CH340 to the ESP32-S3's UART0, so the picker shows only CH340s.
const CH340_VENDOR_ID = 0x1a86;

export function isSerialAvailable(): boolean {
	return typeof navigator !== "undefined" && "serial" in navigator && window.isSecureContext;
}

// Shows the browser's picker of serial ports. Must be called from a user gesture.
export function requestDevicePort(): Promise<SerialPort> {
	return navigator.serial.requestPort({ filters: [{ usbVendorId: CH340_VENDOR_ID }] });
}
