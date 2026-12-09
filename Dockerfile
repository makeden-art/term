# Use the official Node.js 22 slim image as base
FROM node:22-bookworm-slim

# Prevent interactive prompts during package installation
ENV DEBIAN_FRONTEND=noninteractive

# Install system build dependencies for node-pty and Electron runtime dependencies
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends \
    # Build tools for compiling native node-pty
    python3 \
    make \
    g++ \
    libx11-dev \
    libxkbfile-dev \
    # Display & Desktop environment
    xvfb \
    x11vnc \
    openbox \
    dbus-x11 \
    # noVNC (Web client for VNC)
    novnc \
    websockify \
    # Electron runtime dependencies
    libnss3 \
    libatk1.0-0 \
    libatk-bridge2.0-0 \
    libcups2 \
    libdrm2 \
    libgtk-3-0 \
    libgbm1 \
    libasound2 \
    libxshmfence1 \
    libx11-xcb1 \
    libxtst6 \
    libxss1 \
    libxkbfile1 \
    # Extra utilities
    curl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Symlink noVNC vnc.html to index.html so the root URL opens the client directly
RUN ln -s /usr/share/novnc/vnc.html /usr/share/novnc/index.html

# Set working directory
WORKDIR /app

# Copy dependency definitions
COPY package*.json ./

# Install dependencies (both dev and prod, needed for compiling and running)
RUN npm ci

# Rebuild native modules (node-pty) specifically for Electron ABI compatibility
RUN npx --yes @electron/rebuild -f -w node-pty

# Copy the rest of the application files
COPY . .

# Ensure entrypoint is executable
RUN chmod +x entrypoint.sh

# Build the Vite/React application
RUN npm run build

# Port 8080 is for noVNC web interface, Port 5900 is for VNC clients
EXPOSE 8080 5900

# Set environment variables for headless Electron execution
ENV DISPLAY=:99
ENV ELECTRON_DISABLE_SANDBOX=1
ENV NODE_ENV=production

# Run as non-root user and expose container healthcheck
RUN useradd -m -s /bin/bash dmterm && chown -R dmterm:dmterm /app
USER dmterm

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD curl -fsS http://127.0.0.1:8080/ >/dev/null || exit 1

ENTRYPOINT ["/app/entrypoint.sh"]
