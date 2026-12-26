package protocol

import (
	"net"
	"testing"
)

func ipNet(t *testing.T, cidr string) *net.IPNet {
	t.Helper()
	ip, n, err := net.ParseCIDR(cidr)
	if err != nil {
		t.Fatal(err)
	}
	return &net.IPNet{IP: ip, Mask: n.Mask}
}

func TestCollectLANIPv4sFiltersAndRanks(t *testing.T) {
	ifaces := []Iface{
		// Loopback is excluded even if it carries a 127 address.
		{Name: "lo", IsLoop: true, Flags: net.FlagUp | net.FlagLoopback, Addrs: []net.Addr{ipNet(t, "127.0.0.1/8")}},
		// Down interface is excluded.
		{Name: "eth-down", Flags: 0, Addrs: []net.Addr{ipNet(t, "192.168.9.9/24")}},
		// Public address is not a LAN IPv4.
		{Name: "eth-pub", Flags: net.FlagUp, Addrs: []net.Addr{ipNet(t, "8.8.8.8/24"), ipNet(t, "203.0.113.4/24")}},
		// Virtual adapter (WSL/Docker style) ranks below physical adapters.
		{Name: "vEthernet (WSL)", Flags: net.FlagUp, Addrs: []net.Addr{ipNet(t, "172.20.16.1/20")}},
		// Wi-Fi physical adapter.
		{Name: "Wi-Fi", Flags: net.FlagUp, Addrs: []net.Addr{ipNet(t, "192.168.31.20/24")}},
		// Ethernet physical adapter with a link-local (APIPA) address only: ranks last.
		{Name: "Ethernet", Flags: net.FlagUp, Addrs: []net.Addr{ipNet(t, "169.254.10.20/16")}},
		// Duplicate address on another interface appears once.
		{Name: "Ethernet 2", Flags: net.FlagUp, Addrs: []net.Addr{ipNet(t, "192.168.31.20/24")}},
	}
	got := CollectLANIPv4s(ifaces)
	ips := make([]string, 0, len(got))
	for _, g := range got {
		ips = append(ips, g.IP)
	}
	want := []string{"192.168.31.20", "172.20.16.1", "169.254.10.20"}
	if len(ips) != len(want) {
		t.Fatalf("got %v want %v", ips, want)
	}
	for i := range want {
		if ips[i] != want[i] {
			t.Fatalf("got %v want %v", ips, want)
		}
	}
	if got[0].IfName != "Wi-Fi" || got[0].Mask != "255.255.255.0" || got[0].IfIndex != 0 {
		t.Fatalf("primary row unexpected: %+v", got[0])
	}
	if PrimaryLANIPv4(ifaces) != "192.168.31.20" {
		t.Fatalf("primary mismatch: %s", PrimaryLANIPv4(ifaces))
	}
}

func TestPrimaryWithNoUsableAddress(t *testing.T) {
	ifaces := []Iface{
		{Name: "lo", IsLoop: true, Flags: net.FlagUp | net.FlagLoopback, Addrs: []net.Addr{ipNet(t, "127.0.0.1/8")}},
		{Name: "eth", Flags: net.FlagUp, Addrs: []net.Addr{ipNet(t, "198.51.100.5/24")}},
	}
	if got := CollectLANIPv4s(ifaces); len(got) != 0 {
		t.Fatalf("expected no LAN addresses, got %+v", got)
	}
	if PrimaryLANIPv4(ifaces) != "" {
		t.Fatal("expected empty primary")
	}
}

func TestUsableLANIPv4(t *testing.T) {
	cases := map[string]bool{
		"10.0.0.5":     true,
		"192.168.1.10": true,
		"172.16.0.8":   true,
		"172.31.255.1": true,
		"172.32.0.1":   false,
		"100.64.0.1":   true,
		"100.128.0.1":  false,
		"169.254.1.1":  true,
		"127.0.0.1":    false,
		"0.0.0.0":      false,
		"224.0.0.1":    false,
		"8.8.8.8":      false,
	}
	for ip, want := range cases {
		got := UsableLANIPv4(net.ParseIP(ip))
		if got != want {
			t.Errorf("%s: got %v want %v", ip, got, want)
		}
	}
	if UsableLANIPv4(net.ParseIP("::1")) {
		t.Error("IPv6 loopback must not be usable")
	}
}
