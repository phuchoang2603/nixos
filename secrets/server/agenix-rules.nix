let
  server = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKuZN2XPTYV7erg5JLdgSgOUytnj4g1vu3sYqq9PUnh+";
  macbook = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAINOFe4vrl3REBGRpH4/7SbpH9fagoeeqf9ku2xxoEh1u";
  names = [
    "aerofoil.env"
    "apply-vault.json"
    "cliproxyapi.env"
    "github-runner.token"
    "cloudflared.env"
    "karakeep.env"
    "proxmox-mcp.env"
    "radarr.env"
    "restic.password"
    "sonarr.env"
    "terraform-agent.env"
    "traefik.env"
    "truenas-mcp.env"
    "vaultwarden.env"
  ];
in
builtins.listToAttrs (
  map (name: {
    name = "${name}.age";
    value.publicKeys = [
      server
      macbook
    ];
  }) names
)
