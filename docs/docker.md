# Docker containers

Nix declares the containers in `modules/server/containers/`. Each runs as a
systemd service named `docker-<container>`. They share the `proxy` network;
Traefik provides HTTPS access.

## Containers

Web names below use `.home.phuchoang.sbs`.

| Containers | Purpose | Web name |
| --- | --- | --- |
| `traefik` | HTTPS routing and certificates | `traefik` |
| `cloudflared` | Cloudflare Tunnel for `vaultwarden.phuchoang.sbs` and `karakeep.phuchoang.sbs` | — |
| `vaultwarden` | Password vault | — |
| `karakeep`, `karakeep-meilisearch` | Bookmarks and search | — |
| `cli-proxy-api` | Model API gateway | `cliproxyapi` |

## Files and storage

| Path | What to change or store |
| --- | --- |
| `modules/server/containers/<app>.nix` | Container infrastructure and declared app settings |
| `modules/server/containers/default.nix` | Which app modules and groups are enabled |
| `modules/server/containers/lab.nix` | Shared container and image helpers |
| `modules/server/docker.nix` | Docker daemon, network, and startup dependencies |
| `modules/server/lib.nix` | Shared NAS address, paths, and domain |
| `modules/server/containers/media.nix` | Jellyfin, qBittorrent, Prowlarr, Radarr, Sonarr, Chaptarr and FlareSolverr |
| `modules/server/containers/aerofoil.nix` | AeroFoil Switch library server, reading the NAS `iso/Switch` folder |
| `modules/server/storage.nix` | NFS media and iso mounts |
| `modules/server/backup.nix` | Nightly restic backup of `/var/lib/appdata` to the TrueNAS `backup` dataset |
| `secrets/server/*.age` | Static encrypted environment files |
| `/var/lib/appdata/<app>/` | Persistent application data and databases on the server disk |
| `/run/agenix/` | Root-readable decrypted environment files in RAM |

Containers wait for their required mounts. Application directories are created
automatically under `/var/lib/appdata`. Docker images remain on the host disk.
Application-managed tokens and credentials remain in persistent app data.

## Check and restart

```bash
docker ps
systemctl --failed
docker logs --tail 50 cli-proxy-api
sudo journalctl -u docker-cli-proxy-api -n 50 --no-pager
```

Restart a chosen application through systemd:

```bash
sudo systemctl restart docker-cli-proxy-api
```

Replace `cli-proxy-api` with the container name. App-managed settings can be edited in
the app or its persistent files.

## Change and deploy

Edit Nix infrastructure or plugin source, then commit and push to `main`.
The [deployment workflow](deployment.md) builds and activates the change.
That guide also covers manual switches, staging for reboot, and rollback.

Edit static credentials through [agenix](macbook.md#edit-server-secrets).
Changed encrypted files restart their consuming containers on a normal switch.

Custom images are prepared automatically before their containers start and reused
while their tags exist. Edit the recipe to change it, or increase `revision` in
its `lab.mkImage` call to refresh upstream software. Unused images are pruned
daily; application data stays on the NAS disk.
