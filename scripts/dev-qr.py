#!/usr/bin/env python3
"""Print a scannable QR for the Expo dev server, built from cell backgrounds.

Expo's own QR is drawn with block glyphs (`▀`/`▄`/`█`). A terminal that renders
those glyphs shorter than the cell (or at a fractional zoom) leaves seams between
rows and the code stops scanning. This prints the same URL with ANSI background
colours on two spaces per module: the terminal paints each cell edge to edge, so
the geometry never depends on the font.

Requires `python3` and the `qrcode` package (`pip install qrcode`).
Usage:
    pnpm dev:qr                  # exp://<lan-ip>:8081
    pnpm dev:qr -- --port 8082
    pnpm dev:qr -- exp://192.168.1.3:8081
"""

from __future__ import annotations

import argparse
import socket
import sys

try:
    import qrcode
except ImportError:  # pragma: no cover - host tooling, not app code
    sys.exit("dev-qr: python3 needs the qrcode package (pip install qrcode)")


def lan_ip() -> str:
    """The address this host would use to reach the LAN, without sending a packet."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("192.0.2.1", 1))  # TEST-NET-1; only picks the outbound interface
        return sock.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        sock.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="QR for the Expo dev server")
    parser.add_argument("url", nargs="?", help="defaults to exp://<lan-ip>:<port>")
    parser.add_argument("--port", default="8081", help="Metro port (default 8081)")
    parser.add_argument(
        "--invert",
        action="store_true",
        help="dark modules on light cells (some scanners prefer it)",
    )
    args = parser.parse_args()

    url = args.url or f"exp://{lan_ip()}:{args.port}"

    # A pipe or a file gets the URL, not escape codes nobody can read.
    if not sys.stdout.isatty():
        print(url)
        return

    code = qrcode.QRCode(
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        border=4,
        box_size=1,
    )
    code.add_data(url)
    code.make(fit=True)

    light = "\x1b[48;2;255;255;255m  "
    dark = "\x1b[48;2;0;0;0m  "
    if args.invert:
        light, dark = dark, light

    for row in code.get_matrix():
        sys.stdout.write("".join(light if cell else dark for cell in row) + "\x1b[0m\n")
    sys.stdout.write("\x1b[0m")
    print(url)


if __name__ == "__main__":
    main()
