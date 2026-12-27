// Package bridge holds the pure network-interface helpers of the kettu-workbuddy
// native companion. They take interface lists as input so they can be unit tested
// without the host's real network configuration.
package protocol

import (
	"net"
	"sort"
	"strings"
)

// Iface is one network interface the companion enumerates.
type Iface struct {
	Name   string
	Flags  net.Flags
	MTU    int
	Addrs  []net.Addr
	IsUp   bool
	IsLoop bool
}

// IfaceInfo is a single usable LAN IPv4 address on a non-loopback interface.
type IfaceInfo struct {
	IP      string `json:"ip"`
	Mask    string `json:"mask,omitempty"`
	IfName  string `json:"ifName"`
	IfIndex int    `json:"ifIndex"`
}

// ParseIPv4Mask returns the dotted-IPv4 mask when it is a contiguous prefix, else "".
func ParseIPv4Mask(mask net.IPMask) string {
	ones, bits := mask.Size()
	if ones <= 0 || bits != 32 {
		return ""
	}
	ip := net.IP(mask).To4()
	if ip == nil {
		return ""
	}
	return ip.String()
}

// UsableLANIPv4 reports whether ip is a private, CGNAT or link-local IPv4 address
// that a LAN device could use: not loopback, not unspecified, not multicast.
func UsableLANIPv4(ip net.IP) bool {
	v4 := ip.To4()
	if v4 == nil {
		return false
	}
	if v4.IsLoopback() || v4.IsUnspecified() || v4.IsMulticast() {
		return false
	}
	if v4[0] == 0 || v4[0] >= 224 {
		return false
	}
	if v4[0] == 10 {
		return true
	}
	if v4[0] == 172 && v4[1] >= 16 && v4[1] <= 31 {
		return true
	}
	if v4[0] == 192 && v4[1] == 168 {
		return true
	}
	if v4[0] == 100 && v4[1] >= 64 && v4[1] <= 127 {
		return true // CGNAT / Tailscale-style addresses
	}
	if v4[0] == 169 && v4[1] == 254 {
		return true // link-local (APIPA)
	}
	return false
}

// IsVirtualIfaceName names interfaces that are usually virtual adapters. They are
// still listed, but ranked below physical-looking adapters when choosing the primary.
func IsVirtualIfaceName(name string) bool {
	n := strings.ToLower(strings.TrimSpace(name))
	if n == "" {
		return false
	}
	for _, word := range []string{
		"vethernet", "hyper-v", "wsl", "docker", "vmware", "vmnet", "virtualbox", "vbox",
		"loopback", "bluetooth", "tailscale", "zerotier", "wireguard", "tap-", "tun",
		"vpn", "teredo", "isatap", "utun", "bridge", "npcap", "clash", "mihomo", "meta",
		"wintun", "sing-box", "openvpn", "zerotier", "rand", "nordlynx", "mullvad", "wg",
	} {
		if strings.Contains(n, word) {
			return true
		}
	}
	return false
}

// Rank returns a sort key: lower is preferred for the primary LAN IPv4.
// Physical Ethernet/Wi-Fi adapters (no virtual keyword) are preferred; among them
// Ethernet beats Wi-Fi, and link-local/CGNAT come last.
func Rank(info IfaceInfo) int {
	score := 0
	ip := net.ParseIP(info.IP).To4()
	if ip != nil {
		if ip.IsLinkLocalUnicast() {
			score += 500 // APIPA: usually no DHCP lease, least useful for LAN
		} else if ip[0] == 100 && ip[1] >= 64 && ip[1] <= 127 {
			score += 100 // CGNAT / overlay addresses
		}
	}
	if IsVirtualIfaceName(info.IfName) {
		score += 200
	}
	return score
}

// CollectLANIPv4s turns the raw interface list into the usable LAN IPv4 list
// (deduplicated, primary first). It excludes loopback, unspecified, multicast and
// public addresses, and requires the interface to be up (when Flags are given).
func CollectLANIPv4s(ifaces []Iface) []IfaceInfo {
	out := make([]IfaceInfo, 0, len(ifaces))
	seen := map[string]bool{}
	for idx, iface := range ifaces {
		if iface.IsLoop || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		if !iface.IsUp && iface.Flags == 0 {
			continue
		}
		if iface.Flags != 0 && iface.Flags&net.FlagUp == 0 {
			continue
		}
		for _, addr := range iface.Addrs {
			var ip net.IP
			var mask net.IPMask
			switch v := addr.(type) {
			case *net.IPNet:
				ip = v.IP
				mask = v.Mask
			case *net.IPAddr:
				ip = v.IP
			}
			v4 := ip.To4()
			if v4 == nil || !UsableLANIPv4(v4) {
				continue
			}
			s := v4.String()
			if seen[s] {
				continue
			}
			seen[s] = true
			info := IfaceInfo{IP: s, IfName: iface.Name, IfIndex: idx}
			if mask != nil {
				info.Mask = ParseIPv4Mask(mask)
			}
			out = append(out, info)
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		ri, rj := Rank(out[i]), Rank(out[j])
		if ri != rj {
			return ri < rj
		}
		// Within the same rank: lower interface index first (stable discovery order).
		if out[i].IfIndex != out[j].IfIndex {
			return out[i].IfIndex < out[j].IfIndex
		}
		return out[i].IP < out[j].IP
	})
	// IfIndex is only an ordering hint; expose 0-based positions in the final list.
	for i := range out {
		out[i].IfIndex = i
	}
	return out
}

// PrimaryLANIPv4 returns the preferred LAN IPv4, or "" when none exists.
func PrimaryLANIPv4(ifaces []Iface) string {
	list := CollectLANIPv4s(ifaces)
	if len(list) == 0 {
		return ""
	}
	return list[0].IP
}
