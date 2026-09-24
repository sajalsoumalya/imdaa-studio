# NetCDF Studio Node - Installation Guide

## Quick Start (Recommended)

Install and configure in one command:

```bash
curl -fsSL https://raw.githubusercontent.com/YOUR_REPO/main/scripts/install-node-quick.sh | bash -s -- \
  --server http://admin.example.com:3000 \
  --token YOUR_API_TOKEN
```

Replace:
- `http://admin.example.com:3000` with your NetCDF Studio server URL
- `YOUR_API_TOKEN` with your API token (get from Dashboard → Settings → API Tokens)

## Manual Installation

### Prerequisites

- **Operating System**: Ubuntu 20.04+, Debian 11+, CentOS 8+, RHEL 8+, or similar Linux distribution
- **Hardware**: 
  - CPU: 2+ cores recommended
  - RAM: 4GB minimum, 8GB+ recommended
  - Storage: 10GB+ free space
- **Network**: Internet connection for installation, access to NetCDF Studio server

### Step-by-Step Installation

1. **Download the installation script**:

```bash
wget https://raw.githubusercontent.com/YOUR_REPO/main/scripts/install-node.sh
chmod +x install-node.sh
```

2. **Run the installer**:

```bash
sudo ./install-node.sh \
  --server http://admin.example.com:3000 \
  --token YOUR_API_TOKEN
```

3. **Verify the installation**:

```bash
systemctl status netcdf-studio-node
```

## Advanced Options

### Install Specific Version

```bash
sudo ./install-node.sh \
  --server http://admin.example.com:3000 \
  --token YOUR_API_TOKEN \
  --version 2.0.0
```

### Unattended Installation (No Prompts)

```bash
sudo ./install-node.sh \
  --server http://admin.example.com:3000 \
  --token YOUR_API_TOKEN \
  --unattended
```

### Custom Configuration

After installation, edit the configuration file:

```bash
sudo nano /etc/netcdf-studio/config.env
```

Available options:
- `NETCDF_STUDIO_SERVER_URL`: Server URL
- `NETCDF_STUDIO_API_TOKEN`: API authentication token
- `LOG_LEVEL`: Logging level (debug, info, warn, error)
- `MAX_CONCURRENT_JOBS`: Number of parallel jobs (default: 2)
- `ENABLE_GPU`: Enable GPU acceleration (true/false)

**Restart service after changes**:
```bash
sudo systemctl restart netcdf-studio-node
```

## Service Management

### Check Status
```bash
sudo systemctl status netcdf-studio-node
```

### Start Service
```bash
sudo systemctl start netcdf-studio-node
```

### Stop Service
```bash
sudo systemctl stop netcdf-studio-node
```

### Restart Service
```bash
sudo systemctl restart netcdf-studio-node
```

### View Logs
```bash
# Real-time logs
tail -f /var/log/netcdf-studio/service.log

# Error logs
tail -f /var/log/netcdf-studio/service-error.log

# Systemd journal
journalctl -u netcdf-studio-node -f
```

## Troubleshooting

### Service Won't Start

1. **Check logs**:
```bash
tail -n 50 /var/log/netcdf-studio/service-error.log
```

2. **Verify configuration**:
```bash
sudo netcdf-studio-node --server http://admin.example.com:3000 --token YOUR_TOKEN --test
```

3. **Check server connectivity**:
```bash
curl -v http://admin.example.com:3000/api/health
```

### Connection Refused

- Verify server URL is correct (include `http://` or `https://`)
- Check firewall rules on both client and server
- Ensure server is running and accessible

### Authentication Failed

- Verify API token is correct (copy from Dashboard → Settings → API Tokens)
- Check token hasn't expired or been revoked
- Try generating a new token

### Performance Issues

- Increase `MAX_CONCURRENT_JOBS` in config if you have more CPU cores
- Check system resources: `htop` or `top`
- Reduce `MAX_CONCURRENT_JOBS` if system is overloaded

## Uninstallation

```bash
# Stop and disable service
sudo systemctl stop netcdf-studio-node
sudo systemctl disable netcdf-studio-node

# Remove service file
sudo rm /etc/systemd/system/netcdf-studio-node.service
sudo systemctl daemon-reload

# Uninstall package
sudo npm uninstall -g netcdf-studio-node

# Remove configuration (optional)
sudo rm -rf /etc/netcdf-studio /var/log/netcdf-studio
```

## Security Considerations

- **API Token**: Keep your API token secure. It's stored in `/etc/netcdf-studio/config.env` with restricted permissions (600).
- **Network**: Ensure communication with the server uses HTTPS in production.
- **Firewall**: Configure firewall to allow outbound connections to the server.
- **Updates**: Regularly update netcdf-studio-node for security patches:
  ```bash
  sudo npm update -g netcdf-studio-node
  sudo systemctl restart netcdf-studio-node
  ```

## Support

- **Documentation**: https://github.com/YOUR_REPO/wiki
- **Issues**: https://github.com/YOUR_REPO/issues
- **Community**: https://discord.gg/YOUR_INVITE

## License

MIT License - See [LICENSE](LICENSE) for details.
