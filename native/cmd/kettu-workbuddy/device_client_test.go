package main

import "testing"

func TestDeviceClientScope(t *testing.T) {
	desktop := workbuddyInstall{client: "workbuddy", sdk: "desktop-sdk"}
	cli := workbuddyInstall{client: "cli", sdk: "cli-sdk"}
	if cli.matchesDeviceClient("workbuddy", "") || cli.matchesDeviceClient("workbuddy", cli.sdk) || desktop.matchesDeviceClient("cli", "") {
		t.Fatal("client selection must precede path selection")
	}
	if !desktop.matchesDeviceClient("workbuddy", "") || !cli.matchesDeviceClient("cli", cli.sdk) || desktop.matchesDeviceClient("workbuddy", cli.sdk) {
		t.Fatal("unexpected SDK path selection")
	}
}
