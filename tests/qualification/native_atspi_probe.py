"""Read only the process-owned native accessibility tree, never its record text.

Separate short-lived probe so an unavailable accessibility bus cannot hang the
native qualification runner. It neither controls the window nor injects JS.
"""
from __future__ import annotations

import json
import sys


def main() -> int:
    pid = int(sys.argv[1])
    receipt = {"owned_application": False, "interactive_canvas": False, "visited": 0}
    try:
        import gi

        gi.require_version("Atspi", "2.0")
        from gi.repository import Atspi

        Atspi.init()
        desktop = Atspi.get_desktop(0)
        for index in range(min(desktop.get_child_count(), 64)):
            app = desktop.get_child_at_index(index)
            if app is None or app.get_process_id() != pid:
                continue
            receipt["owned_application"] = True
            pending = [(app, 0)]
            while pending and receipt["visited"] < 2000:
                item, depth = pending.pop(0)
                if item is None:
                    continue
                receipt["visited"] += 1
                try:
                    name = item.get_name()
                    states = item.get_state_set()
                    if (name in ("Interactive map", "Mapa interactivo")
                            and states.contains(Atspi.StateType.SHOWING)
                            and states.contains(Atspi.StateType.VISIBLE)):
                        receipt["interactive_canvas"] = True
                        receipt["canvas_role"] = item.get_role_name()
                        break
                    if depth < 18:
                        for child in range(min(item.get_child_count(), 256)):
                            pending.append((item.get_child_at_index(child), depth + 1))
                except Exception:
                    # A node may disappear while WebKit updates its actual tree.
                    continue
            break
    except Exception as exc:
        receipt["error_type"] = type(exc).__name__
    print(json.dumps(receipt))
    return 0 if receipt["interactive_canvas"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
