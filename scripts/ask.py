# Runs a command in a real terminal, answers its [y/N] question with y, and prints what appeared on screen.
import os, pty, sys
seen = b''
pid, fd = pty.fork()
if pid == 0:
    os.execvp(sys.argv[1], sys.argv[1:])
while True:
    try:
        chunk = os.read(fd, 4096)
    except OSError:
        break
    if not chunk:
        break
    answered = b'[y/N]' in seen
    seen += chunk
    if not answered and b'[y/N]' in seen:
        os.write(fd, b'y\r')
os.waitpid(pid, 0)
sys.stdout.buffer.write(seen)
