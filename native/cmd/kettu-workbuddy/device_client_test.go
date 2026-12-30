package main

import (
	"kettu-workbuddy/native/protocol"
	"testing"
)

func TestDeviceClientScope(t *testing.T) {
	for _, client := range []string{"workbuddy", "cli", ""} {
		for _, path := range []string{"", "desktop-sdk", "cli-sdk"} {
			for _, op := range []string{"deviceToken", "deviceTokenStatus"} {
				assertRetired(t, protocol.Request{Type: op, Name: client, Path: path})
			}
		}
	}
}
