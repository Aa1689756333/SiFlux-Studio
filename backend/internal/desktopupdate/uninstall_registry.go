package desktopupdate

import (
	"path/filepath"
	"strings"
)

// windowsUninstallRegistryKeyPath 是安装器写入的卸载项；NSIS 用
// "${INFO_COMPANYNAME}${INFO_PRODUCTNAME}" 拼键名，两者都是 SiFlux。
const windowsUninstallRegistryKeyPath = `Software\Microsoft\Windows\CurrentVersion\Uninstall\SiFluxSiFlux`

var syncWindowsUninstallRegistryVersion = syncWindowsUninstallDisplayVersion

type windowsUninstallRegistryOps struct {
	readInstallLocation func() (string, error)
	readDisplayIcon     func() (string, error)
	writeDisplayVersion func(string) error
}

// normalizeWindowsDisplayVersion 只接受稳定版本号，避免写入异常值。
func normalizeWindowsDisplayVersion(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	bare := strings.TrimPrefix(strings.TrimPrefix(trimmed, "v"), "V")
	if _, err := parseStableVersion("v" + bare); err != nil {
		return ""
	}
	return bare
}

func normalizeWindowsInstallDir(raw string) string {
	cleaned := strings.TrimSpace(raw)
	cleaned = strings.Trim(strings.TrimSpace(cleaned), `"`)
	if cleaned == "" {
		return ""
	}
	cleaned = strings.ReplaceAll(cleaned, "/", `\`)
	uncPrefix := strings.HasPrefix(cleaned, `\\`)
	for strings.Contains(cleaned, `\\`) {
		cleaned = strings.ReplaceAll(cleaned, `\\`, `\`)
	}
	if uncPrefix {
		cleaned = `\` + cleaned
	}
	for len(cleaned) > 1 && strings.HasSuffix(cleaned, `\`) {
		if len(cleaned) == 3 && cleaned[1] == ':' {
			break
		}
		cleaned = strings.TrimSuffix(cleaned, `\`)
	}
	return strings.ToLower(cleaned)
}

func windowsInstallLocationMatches(registeredLocation, installDir string) bool {
	registered := normalizeWindowsInstallDir(registeredLocation)
	active := normalizeWindowsInstallDir(installDir)
	return registered != "" && active != "" && registered == active
}

// applyWindowsUninstallDisplayVersion 只在注册项指向当前安装目录时改版本号，
// 避免改写另一份安装（例如系统级与用户级并存）。
// InstallLocation 可能为空，此时用 DisplayIcon（指向 exe）兜底判断。
func applyWindowsUninstallDisplayVersion(installDir, rawVersion string, ops windowsUninstallRegistryOps) error {
	version := normalizeWindowsDisplayVersion(rawVersion)
	if version == "" || ops.writeDisplayVersion == nil {
		return nil
	}
	registeredDir := ""
	if ops.readInstallLocation != nil {
		value, err := ops.readInstallLocation()
		if err != nil {
			return err
		}
		registeredDir = value
	}
	if !windowsInstallLocationMatches(registeredDir, installDir) {
		if ops.readDisplayIcon == nil {
			return nil
		}
		icon, err := ops.readDisplayIcon()
		if err != nil {
			return err
		}
		if !windowsInstallLocationMatches(filepath.Dir(icon), installDir) {
			return nil
		}
	}
	return ops.writeDisplayVersion(version)
}
