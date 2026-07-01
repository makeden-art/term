#!/bin/bash
set -e

# Clean up leftover X11 locks from previous runs
rm -f /tmp/.X99-lock
rm -rf /tmp/.X11-unix/X99

# Start Xvfb (Virtual Framebuffer)
echo "Starting Xvfb on display :99..."
Xvfb :99 -screen 0 1280x720x24 -ac +extension GLX +render -noreset &
export DISPLAY=:99

# Wait for Xvfb to be ready
for i in {1..10}; do
  if [ -e /tmp/.X11-unix/X99 ]; then
    break
  fi
  sleep 0.1
done

# Start Openbox Window Manager
echo "Starting openbox-session..."
openbox-session &

# Start x11vnc server
echo "Starting x11vnc..."
x11vnc -display :99 -forever -shared -nopw -rfbport 5900 -quiet &

# Start websockify for noVNC
echo "Starting websockify on port 8080..."
websockify --web=/usr/share/novnc 8080 localhost:5900 &

# Start the application based on NODE_ENV
echo "Starting DMTerm app in $NODE_ENV mode..."
if [ "$NODE_ENV" = "development" ]; then
  exec npm run dev
else
  exec npm start
fi
