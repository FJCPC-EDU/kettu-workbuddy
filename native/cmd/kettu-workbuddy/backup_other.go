//go:build !windows

package main

// Never fall back to an unprotected file on an unsupported platform.
func platformBackups() *accountBackups { return nil }
