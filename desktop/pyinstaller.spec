# PyInstaller spec for the standalone desktop build (Phase 2).
# Build (on the target OS):
#   pip install pyinstaller
#   pyinstaller desktop/pyinstaller.spec --distpath dist-desktop
# Produces a self-contained one-folder app: dist-desktop/PRII-AGUAYLUZ/
# The bundle mirrors the repo layout so server/backend/main.py finds data/
# and releases/ with its normal relative paths.

import os
import sys
from pathlib import Path

REPO_ROOT = Path(SPECPATH).resolve().parent
APP_NAME = "PRII-AGUAYLUZ"

# Branding is generated from assets/branding/icon.png by
# thehub-pr/tools/build_program_icons.py, so the frozen build, the committed
# PRII-*.app bundle and the web favicons all trace back to one master.
BRANDING = REPO_ROOT / "assets" / "branding"
EVIDENCE_SOURCE_INTELLIGENCE = REPO_ROOT / "evidence" / "source_intelligence"
# PyInstaller wants .ico on Windows and .icns on macOS; it warns and ignores the
# argument on other platforms, so leave it unset there.
EXE_ICON = str(BRANDING / "icon.ico") if sys.platform == "win32" else None

# Windowed by default (no console window for double-click users). CI sets
# PRII_CONSOLE=1 to build a console binary it can smoke-test with visible stdio.
CONSOLE = os.environ.get("PRII_CONSOLE") == "1"

datas = [
    (str(REPO_ROOT / "dashboard" / "dist"), "dashboard/dist"),
    (str(REPO_ROOT / "data"), "data"),
    (str(REPO_ROOT / "data-sources" / "ionosphere"), "data-sources/ionosphere"),
    (str(REPO_ROOT / "scripts"), "scripts"),
    (str(REPO_ROOT / "src"), "src"),
    (str(REPO_ROOT / "schemas"), "schemas"),
    (str(REPO_ROOT / "config"), "config"),
    # PR-IOM ledger (server/backend/pr_iom_api.py) reads the committed research package.
    (str(REPO_ROOT / "research" / "pr_iom_v0_1"), "research/pr_iom_v0_1"),
    (str(BRANDING / "icon-256.png"), "assets/branding"),
]
if EVIDENCE_SOURCE_INTELLIGENCE.exists():
    datas.append((str(EVIDENCE_SOURCE_INTELLIGENCE), "evidence/source_intelligence"))
if (REPO_ROOT / "outputs").exists():
    datas.append((str(REPO_ROOT / "outputs"), "outputs"))

# PR Grid V2 Cell_Profile API (server/backend/grid_v2_api.py): it resolves its pin
# and repository identity relative to the bundle root and imports the shared
# runtime from federation/spatial via sys.path, which PyInstaller cannot follow.
datas += [
    (str(REPO_ROOT / "federation.json"), "."),
    (
        str(REPO_ROOT / "federation" / "spatial" / "pr_grid_geographic_v2.pin.json"),
        "federation/spatial",
    ),
]
GRID_V2_SPATIAL = str(REPO_ROOT / "federation" / "spatial")

# Qualification-only opt-in. The default production build is unchanged.
# The target runner must provide matching OS GTK/WebKitGTK libraries and a
# Python interpreter with a working GI binding. PyInstaller has no standard
# WebKit2 typelib hook; the additional inputs must be explicit and complete.
native_gtk_trial = os.environ.get("PRII_LINUX_GTK_NATIVE") == "1"
if native_gtk_trial:
    if sys.platform != "linux":
        raise RuntimeError("the GTK native qualification build is Linux only")
    from gi import require_version
    require_version("Gtk", "3.0")
    require_version("WebKit2", "4.1")
    require_version("Soup", "3.0")
    from gi.repository import Gtk, WebKit2, Soup
    # This import proves the actual pywebview adapter resolves, without opening a window.
    import webview.platforms.gtk
    typelib_dir = Path(os.environ["PRII_GTK_TYPELIB_DIR"]).resolve(strict=True)
    for typelib in ("WebKit2-4.1.typelib", "JavaScriptCore-4.1.typelib",
                    "Soup-3.0.typelib", "WebKit2WebExtension-4.1.typelib"):
        resolved = typelib_dir / typelib
        if not resolved.is_file():
            raise RuntimeError(f"Linux GTK qualification requires {typelib}")
        datas.append((str(resolved), "gi_typelibs"))

# src/ must be on both pathex and datas: pathex makes aguayluz importable as a module
# (required for server.backend.app's module-scope imports), while datas ensures the
# bundled scripts (federation-export) can find src/ files at runtime.
a = Analysis(
    [str(REPO_ROOT / "desktop" / "launch.py")],
    pathex=[str(REPO_ROOT), str(REPO_ROOT / "src"), GRID_V2_SPATIAL],
    datas=datas,
    hiddenimports=[
        "server.backend.grid_v2_api",
        "pr_grid_v2_runtime",
        "uvicorn.logging",
        "uvicorn.loops.auto",
        "uvicorn.protocols.http.auto",
        "uvicorn.protocols.websockets.auto",
        "uvicorn.lifespan.on",
        "desktop.app_server",
        "server.backend.app",
        "aguayluz",
        "aguayluz.cave_karst",
        "server.backend.main",
        # src-layout application package reached transitively from
        # server.backend.cave_karst_api in the frozen backend.
        "aguayluz.cave_karst",
        # src-layout application package reached transitively from
        # server.backend.regulatory_api in the frozen backend.
        "aguayluz.regulatory_db",
        # Shared desktop-wrapper runtime (thehub-pr/packages/prii_desktop),
        # imported by the desktop/ shims — bundle it into the frozen build.
        "prii_desktop",
        "prii_desktop.launcher",
        "prii_desktop.appserver",
        "prii_desktop.config",
        "prii_desktop.setup_center",
        "prii_desktop.launchpad",
        "desktop.setup_actions",
        # Loaded by the in-app federation export action from bundled source.
        "prii_export_utils",
        "jsonschema",
        "yaml",
    ],
    excludes=["PyQt5", "PyQt6", "PySide2", "PySide6", "qtpy"] if native_gtk_trial else [],
    noarchive=False,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    exclude_binaries=True,
    name=APP_NAME,
    console=CONSOLE,
    icon=EXE_ICON,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    name=APP_NAME,
)

if sys.platform == "darwin":
    app = BUNDLE(
        coll,
        name=f"{APP_NAME}.app",
        icon=str(BRANDING / "AppIcon.icns"),
        bundle_identifier="pr.prii.aguayluz",
        info_plist={
            "CFBundleDisplayName": "AguaYLuz",
            "CFBundleName": "AguaYLuz",
        },
    )
