"""Local server without caching: python serve.py [port]"""
import errno, functools, http.server, pathlib, sys
class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.woff2': 'font/woff2'}
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store'); super().end_headers()
    def log_message(self, *a): pass

class LocalServer(http.server.ThreadingHTTPServer):
    # Windows otherwise allows two running servers to bind the same port.
    allow_reuse_address = sys.platform != 'win32'


port = int(sys.argv[1]) if len(sys.argv) > 1 else 5211
handler = functools.partial(H, directory=pathlib.Path(__file__).parent)
try:
    server = LocalServer(('127.0.0.1', port), handler)
except OSError as error:
    if error.errno != errno.EADDRINUSE and getattr(error, 'winerror', None) != 10048:
        raise
    command = 'python' if sys.platform == 'win32' else 'python3'
    alternative = 5301 if port == 5300 else 5300
    sys.exit(f'Port {port} is in use, so try {command} serve.py {alternative}.')

with server:
    print(f'http://127.0.0.1:{server.server_port}/', flush=True)
    server.serve_forever()
