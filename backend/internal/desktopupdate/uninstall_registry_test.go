package desktopupdate

import "testing"

func TestApplyWindowsUninstallDisplayVersionUsesDisplayIcon(t *testing.T) {
	var written []string
	ops := windowsUninstallRegistryOps{
		readInstallLocation: func() (string, error) { return "", nil },
		readDisplayIcon:     func() (string, error) { return `D:\Programs\SiFlux\SiFlux.exe`, nil },
		writeDisplayVersion: func(version string) error {
			written = append(written, version)
			return nil
		},
	}
	if err := applyWindowsUninstallDisplayVersion(`D:\Programs\SiFlux`, "1.2.5", ops); err != nil {
		t.Fatal(err)
	}
	if len(written) != 1 || written[0] != "1.2.5" {
		t.Fatalf("empty InstallLocation must fall back to DisplayIcon, got %v", written)
	}

	written = nil
	ops.readDisplayIcon = func() (string, error) { return `C:\Other\SiFlux\SiFlux.exe`, nil }
	if err := applyWindowsUninstallDisplayVersion(`D:\Programs\SiFlux`, "1.2.5", ops); err != nil {
		t.Fatal(err)
	}
	if len(written) != 0 {
		t.Fatalf("another install must stay untouched, got %v", written)
	}
}

func TestNormalizeWindowsDisplayVersion(t *testing.T) {
	cases := map[string]string{
		"v1.2.5":   "1.2.5",
		"V1.2.5":   "1.2.5",
		"1.2.5":    "1.2.5",
		" v1.0.0 ": "1.0.0",
		"":         "",
		"abc":      "",
		"1.2":      "",
	}
	for input, want := range cases {
		if got := normalizeWindowsDisplayVersion(input); got != want {
			t.Fatalf("normalizeWindowsDisplayVersion(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestNormalizeWindowsInstallDir(t *testing.T) {
	cases := map[string]string{
		`C:\Program Files\SiFlux`:   `c:\program files\siflux`,
		`"C:\Program Files\SiFlux"`: `c:\program files\siflux`,
		`C:/Program Files/SiFlux/`:  `c:\program files\siflux`,
		`C:\Program Files\SiFlux\\`: `c:\program files\siflux`,
		`  `:                        ``,
	}
	for input, want := range cases {
		if got := normalizeWindowsInstallDir(input); got != want {
			t.Fatalf("normalizeWindowsInstallDir(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestApplyWindowsUninstallDisplayVersion(t *testing.T) {
	var written []string
	ops := func(registered string) windowsUninstallRegistryOps {
		return windowsUninstallRegistryOps{
			readInstallLocation: func() (string, error) { return registered, nil },
			writeDisplayVersion: func(version string) error {
				written = append(written, version)
				return nil
			},
		}
	}

	if err := applyWindowsUninstallDisplayVersion(`C:\Apps\SiFlux`, "v1.2.5", ops(`C:\Apps\SiFlux`)); err != nil {
		t.Fatal(err)
	}
	if len(written) != 1 || written[0] != "1.2.5" {
		t.Fatalf("matching install dir must write the version, got %v", written)
	}

	written = nil
	if err := applyWindowsUninstallDisplayVersion(`C:\Apps\SiFlux`, "v1.2.5", ops(`C:\Other\SiFlux`)); err != nil {
		t.Fatal(err)
	}
	if len(written) != 0 {
		t.Fatalf("another install location must stay untouched, got %v", written)
	}

	written = nil
	if err := applyWindowsUninstallDisplayVersion(`C:\Apps\SiFlux`, "", ops(`C:\Apps\SiFlux`)); err != nil {
		t.Fatal(err)
	}
	if len(written) != 0 {
		t.Fatalf("invalid version must be skipped, got %v", written)
	}
}
