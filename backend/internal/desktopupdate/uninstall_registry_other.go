//go:build !windows

package desktopupdate

// syncWindowsUninstallDisplayVersion 在非 Windows 平台不做任何事。
func syncWindowsUninstallDisplayVersion(installDir, rawVersion string) error {
	return applyWindowsUninstallDisplayVersion(installDir, rawVersion, windowsUninstallRegistryOps{})
}