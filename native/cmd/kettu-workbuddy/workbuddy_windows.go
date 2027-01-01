package main

import (
	"fmt"
	"os"
	"runtime"
	"sync"
	"syscall"
	"unsafe"

	"kettu-workbuddy/native/protocol"
)

// Win32 metadata APIs only. Load each system library once with a restricted
// search path. An unavailable API disables detection without affecting relay.
type desktopAPI struct {
	folder, verify, provider, signer, cert, certName, copyMemory *syscall.Proc
	size, version, query                                         *syscall.Proc
}

var windowsDesktop = sync.OnceValue(func() *desktopAPI {
	load := kernel32.NewProc("LoadLibraryExW")
	missing := false
	library := func(name string) func(string) *syscall.Proc {
		path, _ := syscall.UTF16PtrFromString(name)
		const searchSystem32 = 0x800
		h, _, _ := load.Call(uintptr(unsafe.Pointer(path)), 0, searchSystem32)
		dll := syscall.DLL{Name: name, Handle: syscall.Handle(h)}
		return func(symbol string) *syscall.Proc {
			if h == 0 {
				missing = true
				return nil
			}
			proc, err := dll.FindProc(symbol)
			if err != nil {
				missing = true
			}
			return proc
		}
	}
	trust := library("wintrust.dll")
	version := library("version.dll")
	api := &desktopAPI{
		folder:     library("shell32.dll")("SHGetFolderPathW"),
		verify:     trust("WinVerifyTrust"),
		provider:   trust("WTHelperProvDataFromStateData"),
		signer:     trust("WTHelperGetProvSignerFromChain"),
		cert:       trust("WTHelperGetProvCertFromChain"),
		certName:   library("crypt32.dll")("CertGetNameStringW"),
		copyMemory: library("kernel32.dll")("RtlMoveMemory"),
		size:       version("GetFileVersionInfoSizeExW"),
		version:    version("GetFileVersionInfoExW"),
		query:      version("VerQueryValueW"),
	}
	if missing {
		return nil
	}
	return api
})

func workbuddyStatus() protocol.WorkBuddyStatus {
	api := windowsDesktop()
	if api == nil {
		return protocol.WorkBuddyStatus{Found: []protocol.WorkBuddyInstall{}}
	}
	var bases []string
	// CSIDL_LOCAL_APPDATA, CSIDL_PROGRAM_FILES and CSIDL_PROGRAM_FILESX86.
	for _, id := range []uintptr{0x1c, 0x26, 0x2a} {
		var buf [syscall.MAX_PATH]uint16
		hr, _, _ := api.folder.Call(0, id, 0, 0, uintptr(unsafe.Pointer(&buf[0])))
		if hr == 0 {
			bases = append(bases, syscall.UTF16ToString(buf[:]))
		}
	}
	return workbuddyStatusAt(bases, api.inspect)
}

// WINTRUST_FILE_INFO and WINTRUST_DATA from wintrust.h with the file union arm.
type trustFile struct {
	size    uint32
	path    *uint16
	file    syscall.Handle
	subject *syscall.GUID
}

type trustData struct {
	size                   uint32
	policy, client         uintptr
	ui, revocation, choice uint32
	file                   *trustFile
	action                 uint32
	state                  uintptr
	url                    *uint16
	flags, context         uint32
	settings               uintptr
}

// Read the publisher organization from the signer Windows actually verified,
// never from the file description or from a separately selected certificate.
func (api *desktopAPI) publisher(file *trustFile) string {
	action := syscall.GUID{Data1: 0xaac56b, Data2: 0xcd44, Data3: 0x11d0,
		Data4: [8]byte{0x8c, 0xc2, 0x00, 0xc0, 0x4f, 0xc2, 0x95, 0xee}} // WINTRUST_ACTION_GENERIC_VERIFY_V2
	const (
		noUI          = 2
		fileChoice    = 1
		verifyState   = 1
		closeState    = 2
		cacheOnly     = 0x1000 // WTD_CACHE_ONLY_URL_RETRIEVAL
		disableMD2MD4 = 0x2000
	)
	data := trustData{size: uint32(unsafe.Sizeof(trustData{})), ui: noUI, choice: fileChoice,
		file: file, action: verifyState, flags: cacheOnly | disableMD2MD4}
	verify := func() uintptr {
		status, _, _ := api.verify.Call(^uintptr(0), uintptr(unsafe.Pointer(&action)), uintptr(unsafe.Pointer(&data)))
		return status
	}
	defer func() {
		data.action = closeState
		verify()
	}()
	if verify() != 0 || data.state == 0 {
		return ""
	}
	provider, _, _ := api.provider.Call(data.state)
	if provider == 0 {
		return ""
	}
	signer, _, _ := api.signer.Call(provider, 0, 0, 0)
	if signer == 0 {
		return ""
	}
	cert, _, _ := api.cert.Call(signer, 0)
	if cert == 0 {
		return ""
	}
	// Copy just the cbStruct and pCert prefix of CRYPT_PROVIDER_CERT while
	// WinTrust owns it. Its pointers must not outlive WTD_STATEACTION_CLOSE.
	var leaf struct {
		size    uint32
		context uintptr
	}
	api.copyMemory.Call(uintptr(unsafe.Pointer(&leaf)), cert, unsafe.Sizeof(leaf))
	if uintptr(leaf.size) < unsafe.Sizeof(leaf) || leaf.context == 0 {
		return ""
	}
	const certNameAttr = 3
	oid := []byte{'2', '.', '5', '.', '4', '.', '1', '0', 0} // organizationName
	var buf [256]uint16
	n, _, _ := api.certName.Call(leaf.context, certNameAttr, 0, uintptr(unsafe.Pointer(&oid[0])), uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	if n <= 1 || n > uintptr(len(buf)) {
		return ""
	}
	return syscall.UTF16ToString(buf[:n])
}

func (api *desktopAPI) inspect(f *os.File) (signedProduct, bool) {
	path, err := syscall.UTF16PtrFromString(f.Name())
	if err != nil {
		return signedProduct{}, false
	}
	file := trustFile{size: uint32(unsafe.Sizeof(trustFile{})), path: path, file: syscall.Handle(f.Fd())}
	publisher := api.publisher(&file)
	runtime.KeepAlive(f)
	if publisher == "" {
		return signedProduct{}, false
	}
	name, version := api.productInfo(path)
	return signedProduct{name, publisher, version}, name != ""
}

// Read the signed executable's neutral version resource, without loading it as
// code and without consulting a separately installed language pack.
func (api *desktopAPI) productInfo(path *uint16) (string, fileVersion) {
	const neutral = 2 // FILE_VER_GET_NEUTRAL
	size, _, _ := api.size.Call(neutral, uintptr(unsafe.Pointer(path)), 0)
	if size == 0 || size > 1<<20 {
		return "", fileVersion{}
	}
	data := make([]byte, size)
	ok, _, _ := api.version.Call(neutral, uintptr(unsafe.Pointer(path)), 0, size, uintptr(unsafe.Pointer(&data[0])))
	if ok == 0 {
		return "", fileVersion{}
	}
	query := func(key string, dst unsafe.Pointer) uint32 {
		keyPtr, _ := syscall.UTF16PtrFromString(key)
		var n uint32
		ok, _, _ := api.query.Call(uintptr(unsafe.Pointer(&data[0])), uintptr(unsafe.Pointer(keyPtr)), uintptr(dst), uintptr(unsafe.Pointer(&n)))
		if ok == 0 {
			return 0
		}
		return n
	}
	// VS_FIXEDFILEINFO starts with the signature, structure version, and two
	// DWORDs holding the four numeric file version components.
	var fixed *struct{ signature, structure, ms, ls uint32 }
	var lang *struct{ language, codepage uint16 }
	if query(`\`, unsafe.Pointer(&fixed)) < 16 || fixed == nil || fixed.signature != 0xfeef04bd ||
		query(`\VarFileInfo\Translation`, unsafe.Pointer(&lang)) < 4 || lang == nil {
		return "", fileVersion{}
	}
	v := fileVersion{uint16(fixed.ms >> 16), uint16(fixed.ms), uint16(fixed.ls >> 16), uint16(fixed.ls)}
	key := fmt.Sprintf(`\StringFileInfo\%04x%04x\ProductName`, lang.language, lang.codepage)
	var name *uint16
	n := query(key, unsafe.Pointer(&name))
	if n < 2 || n > 128 || name == nil {
		return "", fileVersion{}
	}
	return syscall.UTF16ToString(unsafe.Slice(name, n)), v
}
