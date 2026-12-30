package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// Only the reviewed Kettu harness, using the official bin entry. Never search PATH,
// run a .cmd shim, install packages or accept executable locations from the caller.
const cliVersion = "2.192.0"

func cliRegular(path string) bool {
	if !filepath.IsAbs(path) || len(filepath.VolumeName(path)) != 2 {
		return false
	}
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil || !strings.EqualFold(path, resolved) {
		return false
	}
	st, err := os.Stat(path)
	return err == nil && st.Mode().IsRegular()
}

func cliInstall() (string, string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", "", err
	}
	node := filepath.Join(os.Getenv("ProgramFiles"), "nodejs", "node.exe")
	pkg := filepath.Join(home, ".kettu", "harnesses", "codebuddy", cliVersion, "node_modules", "@tencent-ai", "codebuddy-code")
	bin := filepath.Join(pkg, "bin", "codebuddy")
	manifest := filepath.Join(pkg, "package.json")
	if runtime.GOOS != "windows" || runtime.GOARCH != "amd64" || !cliRegular(node) || !cliRegular(bin) || !cliRegular(manifest) || !cliRegular(filepath.Join(pkg, "dist", "codebuddy-headless.js")) {
		return "", "", errors.New("CLI unavailable")
	}
	f, err := os.Open(manifest)
	if err != nil {
		return "", "", err
	}
	defer f.Close()
	var info struct{ Name, Version string }
	if json.NewDecoder(io.LimitReader(f, 64<<10)).Decode(&info) != nil || info.Name != "@tencent-ai/codebuddy-code" || info.Version != cliVersion {
		return "", "", errors.New("CLI package mismatch")
	}
	return node, bin, nil
}

// Do not inherit API keys, Node injection options, plugin paths, custom endpoints,
// settings or proxies. The installed CLI owns login, refresh and X-Device-Token.
func cliEnvironment(node string) []string {
	env := []string{
		"CODEBUDDY_INTERNET_ENVIRONMENT=internal",
		"CODEBUDDY_API_KEY_DISABLED=1", "CODEBUDDY_API_KEY_HELPER_DISABLED=1",
		"CODEBUDDY_DISABLE_PROXY_CONFIG_FILE=1", "CODEBUDDY_PRE_MESSAGE_COMPACT=0",
		"CODEBUDDY_DISABLE_PLUGIN_INSTALLS=1", "CODEBUDDY_SKIP_BUILTIN_MARKETPLACE=1",
		"CODEBUDDY_DISABLE_EXTENDED_PLUGIN_HOOKS=1", "CODEBUDDY_DISABLE_WORKFLOWS=1",
		"CODEBUDDY_DISABLE_CUSTOM_MODELS_FILE=1", "CODEBUDDY_DISABLE_REMOTE_CONTROL=1",
		"CODEBUDDY_DISABLE_HOT_RELOAD=1", "CODEBUDDY_DISABLE_CRON=1", "CODEBUDDY_DISABLE_IDE=1",
		"CODEBUDDY_DISABLE_SHELL_SNAPSHOT=1", "CODEBUDDY_DISABLE_SYSTEM_REMINDER_MD=1",
		"CODEBUDDY_DISABLE_SYSTEM_INFO_GIT=1", "CODEBUDDY_DISABLE_GIT_PROMPT_CONTEXT=1",
		"CODEBUDDY_GIT_REPO_SCAN_DISABLED=1", "CODEBUDDY_SKIP_GIT_BASH_CHECK=1",
		"CODEBUDDY_CODE_DISABLE_BACKGROUND_TASKS=1", "CODEBUDDY_CODE_DISABLE_FILE_CHECKPOINTING=1",
		"CODEBUDDY_DISABLE_BUILTIN_SUBAGENTS=1", "CODEBUDDY_DISABLE_FORK_SUBAGENT=1",
		"CODEBUDDY_DISABLE_AUTO_MEMORY=1", "CODEBUDDY_CODE_DISABLE_AUTO_MEMORY=1",
		"CODEBUDDY_DISABLE_PARENT_MEMORY=1", "CODEBUDDY_MEMORY_ENABLED=0", "CODEBUDDY_TEAM_MEMORY_ENABLED=0",
		"CODEBUDDY_MEMORY_EXTRACTION_DISABLED=1", "CODEBUDDY_MEMORY_RELEVANCE_DISABLED=1",
		"CODEBUDDY_PROMPT_SUGGESTION_DISABLED=1", "CODEBUDDY_CODE_DISABLE_SESSION_SUMMARY=1",
		"CODEBUDDY_DISABLE_FILE_LOGS=1", "CODEBUDDY_DISABLE_TRACE_COLLECTOR=1",
		"CODEBUDDY_DISABLE_COMPILE_CACHE=1", "CODEBUDDY_CODE_ENABLE_TELEMETRY=0",
		"PATH=" + filepath.Dir(node) + ";" + filepath.Join(os.Getenv("SystemRoot"), "System32"),
	}
	for _, key := range []string{"SystemRoot", "WINDIR", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ProgramFiles", "ProgramData", "TEMP", "TMP", "COMPUTERNAME", "USERNAME", "USERDOMAIN"} {
		if value := os.Getenv(key); value != "" {
			env = append(env, key+"="+value)
		}
	}
	return env
}

// No caller strings, tool definitions or history in the process arguments.
// The SDK's requestTimeoutMs flag is not supported in this CLI version.
func cliArgs(bin, session string) []string {
	return (cliOptions{}).args(bin, session)
}

func (o cliOptions) args(bin, session string) []string {
	settings := map[string]any{"disableAllHooks": true, "enabledPlugins": map[string]bool{},
		"autoCompactEnabled": false, "enableModelRequestedCompact": false}
	tools, sources := "", ""
	if o.Version == 1 {
		// SDK settingSources: [] maps to the explicit "none" sentinel.
		sources = "none"
	}
	if o.Tools {
		// A single per-process SDK server. Unlike a list of function names,
		// the documented per-server rule stays small on Windows.
		tools = cliMCPPrefix + "*"
		settings["deferToolLoading"] = false
	} else {
		settings["permissions"] = map[string]any{"deny": []string{"*"}}
	}
	if o.Effort == "none" {
		settings["alwaysThinkingEnabled"] = false
	}
	config, _ := json.Marshal(settings)
	args := []string{bin, "--print", "--input-format", "stream-json", "--output-format", "stream-json",
		"--verbose", "--include-partial-messages", "--session-id", session, "--agent", "cli",
		"--tools", tools, "--permission-mode", "dontAsk", "--max-turns", "1",
		"--setting-sources", sources, "--settings", string(config),
		"--strict-mcp-config", "--no-plugin-management", "--no-session-persistence", "--no-orphans"}
	if o.Tools {
		args = append(args, "--allowedTools", tools)
	}
	if o.Effort != "" && o.Effort != "none" {
		args = append(args, "--effort", o.Effort)
	}
	return args
}

type cliProcess struct {
	input   *json.Encoder
	output  *bufio.Scanner
	close   func()
	options cliOptions
	bridge  *cliBridge
}

func cliPipe(in io.Writer, out io.Reader, close func()) *cliProcess {
	scan := bufio.NewScanner(io.LimitReader(out, 32<<20))
	scan.Buffer(make([]byte, 64<<10), 8<<20)
	return &cliProcess{input: json.NewEncoder(in), output: scan, close: close}
}

// Kettu gives the companion its own persistent working directory. Only the CLI
// opens its login file. Neither a UID nor a caller-supplied path names it.
func cliProfileDir(profile string) (string, error) {
	root, err := os.Getwd()
	if err != nil || !cliKey.MatchString(profile) || !filepath.IsAbs(root) || len(filepath.VolumeName(root)) != 2 {
		return "", errors.New("invalid CLI login directory")
	}
	root, err = filepath.EvalSymlinks(root)
	if err != nil {
		return "", err
	}
	dir := filepath.Join(root, "cli-login-"+profile)
	if filepath.Dir(dir) != root {
		return "", errors.New("invalid CLI login path")
	}
	resolved, err := filepath.EvalSymlinks(dir)
	if !os.IsNotExist(err) && (err != nil || !strings.EqualFold(resolved, dir)) {
		return "", errors.New("redirected CLI login directory")
	}
	return dir, nil
}

func forgetCLIProfile(profile string) bool {
	dir, err := cliProfileDir(profile)
	return err == nil && os.RemoveAll(dir) == nil
}

func cliProfileReady(profile string) bool {
	dir, err := cliProfileDir(profile)
	return err == nil && cliRegular(filepath.Join(dir, "account.info"))
}

func startCodeBuddy(ctx context.Context, session, profile string) (*cliProcess, error) {
	node, bin, err := cliInstall()
	if err != nil {
		return nil, err
	}
	options, _ := ctx.Value(cliOptionsKey{}).(cliOptions)
	env := cliEnvironment(node)
	if options.MaxTokens > 0 {
		env = append(env, "CODEBUDDY_CODE_MAX_OUTPUT_TOKENS="+strconv.Itoa(options.MaxTokens))
	}
	if profile != "" {
		login, err := cliProfileDir(profile)
		if err != nil {
			return nil, err
		}
		if st, err := os.Lstat(login); err != nil || !st.IsDir() {
			return nil, errors.New("missing CLI login directory")
		}
		path := filepath.Join(login, "account.info")
		if _, err := os.Lstat(path); !os.IsNotExist(err) && !cliRegular(path) {
			return nil, errors.New("invalid CLI login file")
		}
		// CodeBuddy 2.192.0 dist-server/types/node/authentication/auth-directory.d.ts.
		// Keep the product home, device identity and default login untouched.
		env = append(env, "CODEBUDDY_AUTH_FILE_PATH="+path)
	}
	// Kettu starts the companion in private plugin data. Use an empty, exclusive
	// child per turn, independent of the user's project and the system temp dir.
	root, err := os.Getwd()
	if err != nil {
		return nil, err
	}
	dir := filepath.Join(root, "cli-"+session)
	if err := os.Mkdir(dir, 0700); err != nil {
		return nil, err
	}
	cmd := exec.CommandContext(ctx, node, options.args(bin, session)...)
	cmd.Env, cmd.Dir = env, dir
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	cmd.WaitDelay = time.Second
	// Stderr is deliberately discarded. Stdout is only consumed by the protocol decoder.
	in, err := cmd.StdinPipe()
	if err != nil {
		os.Remove(dir)
		return nil, err
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		in.Close()
		os.Remove(dir)
		return nil, err
	}
	if err = cmd.Start(); err != nil {
		in.Close()
		out.Close()
		os.Remove(dir)
		return nil, err
	}
	// A descendant can briefly hold a pipe open as the Windows job exits.
	// Unblock reads and large stdin writes at the deadline regardless.
	stop := context.AfterFunc(ctx, func() {
		_ = in.Close()
		_ = out.Close()
	})
	return cliPipe(in, out, func() {
		stop()
		in.Close()
		// The CLI's Windows --no-orphans job closes descendants on process exit.
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		_ = os.Remove(dir)
	}), nil
}
