//go:build windows

package desktopupdate

import (
	"errors"
	"strings"

	"golang.org/x/sys/windows/registry"
)

// syncWindowsUninstallDisplayVersion 让「应用和功能」里显示的版本号跟上更新结果。
func syncWindowsUninstallDisplayVersion(installDir, rawVersion string) error {
	key, err := registry.OpenKey(registry.CURRENT_USER, windowsUninstallRegistryKeyPath, registry.QUERY_VALUE|registry.SET_VALUE)
	if err != nil {
		if errors.Is(err, registry.ErrNotExist) {
			return nil
		}
		return err
	}
	defer key.Close()
	return applyWindowsUninstallDisplayVersion(installDir, rawVersion, windowsUninstallRegistryOps{
		readInstallLocation: func() (string, error) {
			value, _, readErr := key.GetStringValue("InstallLocation")
			if errors.Is(readErr, registry.ErrNotExist) {
				return "", nil
			}
			return value, readErr
		},
		readDisplayIcon: func() (string, error) {
			value, _, readErr := key.GetStringValue("DisplayIcon")
			if errors.Is(readErr, registry.ErrNotExist) {
				return "", nil
			}
			return strings.Trim(strings.TrimSpace(value), `"`), readErr
		},
		writeDisplayVersion: func(version string) error {
			return key.SetStringValue("DisplayVersion", version)
		},
	})
}
