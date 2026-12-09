{ lib, pkgs, ... }:

let
  proxmoxMcp = pkgs.writeShellApplication {
    name = "proxmox-mcp";
    runtimeInputs = [ pkgs.docker ];
    text = ''
      exec docker run -i --rm \
        --add-host pve.lan:10.69.1.1 \
        --env-file /run/agenix/proxmox-mcp.env \
        -e PROXMOX_HOST=pve.lan \
        -e PROXMOX_VERIFY_SSL=true \
        -e PROXMOX_CA_BUNDLE=/pve-root-ca.pem \
        -e PROXMOX_READ_ONLY=true \
        -v ${./pve-root-ca.pem}:/pve-root-ca.pem:ro \
        ghcr.io/ry-ops/proxmox-mcp-server:latest
    '';
  };

  truenasMcpConfig = pkgs.writeText "truenas-mcp-config.json" (
    builtins.toJSON {
      systems = [
        {
          name = "truenas";
          host = "10.69.1.102";
          username = "truenas_admin";
          apiKeyEnv = "TRUENAS_API_KEY";
          allowSelfSigned = true;
        }
      ];
    }
  );

  truenasMcp = pkgs.writeShellApplication {
    name = "truenas-mcp";
    runtimeInputs = [ pkgs.nodejs ];
    text = ''
      set -a
      # shellcheck source=/dev/null
      . /run/agenix/truenas-mcp.env
      set +a
      exec npx -y @truenas/mcp@0.1.12 --config ${truenasMcpConfig}
    '';
  };
in
{
  imports = [
    ../base/cli.nix
    ./apply-workflow.nix
  ];

  programs.mcp.servers.proxmox.command = lib.getExe proxmoxMcp;
  programs.mcp.servers.truenas.command = lib.getExe truenasMcp;

  programs.mcp.servers.playwright = {
    command = lib.getExe pkgs.playwright-mcp;
    args = [
      "--cdp-endpoint"
      "http://127.0.0.1:9222"
      "--allow-unrestricted-file-access"
      "--output-dir"
      "/tmp/playwright-mcp"
    ];
  };
}
