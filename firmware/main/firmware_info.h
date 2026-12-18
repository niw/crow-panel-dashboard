#pragma once

// The length of the SHA-256 of the app's ELF in hexadecimal, with its NUL.
#define FIRMWARE_SHA256_SIZE 65

// The version of the firmware, such as "6afbb5b", from git describe when it was built.
const char *firmware_version(void);

// The SHA-256 of the app's ELF in lowercase hexadecimal, which names the build as appSha256 of a release does.
void firmware_sha256(char sha256[FIRMWARE_SHA256_SIZE]);
