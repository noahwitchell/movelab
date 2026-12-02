# MoveLab dev server.
#   http://127.0.0.1:<port>          for the Mac (preview pane)
#   https://<mac LAN IP>:<port+1>    for the iPhone (camera + motion sensors need HTTPS)
# Makes a self-signed certificate for the Mac's current LAN IP on first run (or when the IP changes).
import functools, http.server, os, socket, ssl, subprocess, sys, threading

port = int(sys.argv[1]) if len(sys.argv) > 1 else 5195
root = os.path.abspath(sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), '..'))
cert_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cert')
os.makedirs(cert_dir, exist_ok=True)

def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('10.255.255.255', 1)); return s.getsockname()[0]
    except Exception:
        return '127.0.0.1'
    finally:
        s.close()

ip = lan_ip()
host = socket.gethostname()
crt, key, ipfile = (os.path.join(cert_dir, n) for n in ('dev.crt', 'dev.key', 'ip.txt'))
if not (os.path.exists(crt) and os.path.exists(ipfile) and open(ipfile).read().strip() == ip):
    subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '825',
                    '-keyout', key, '-out', crt, '-subj', '/CN=MoveLab dev',
                    '-addext', f'subjectAltName=IP:{ip},IP:127.0.0.1,DNS:localhost,DNS:{host}'],
                   check=True, capture_output=True)
    open(ipfile, 'w').write(ip)

class NoCache(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json'}
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()
    def log_message(self, fmt, *args):
        sys.stderr.write('%s %s\n' % (self.address_string(), fmt % args))

handler = functools.partial(NoCache, directory=root)
https = http.server.ThreadingHTTPServer(('0.0.0.0', port + 1), handler)
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); ctx.load_cert_chain(crt, key)
https.socket = ctx.wrap_socket(https.socket, server_side=True)
threading.Thread(target=https.serve_forever, daemon=True).start()
print(f'MoveLab: http://127.0.0.1:{port}   iPhone: https://{ip}:{port + 1}', flush=True)
http.server.ThreadingHTTPServer(('127.0.0.1', port), handler).serve_forever()
