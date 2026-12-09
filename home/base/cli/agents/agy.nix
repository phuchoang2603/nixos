{ config, lib, ... }:

let
  cfg = config.programs.agy;
in
{
  options.programs.agy = {
    enable = lib.mkEnableOption "the global configuration of the Antigravity CLI";
    skills = lib.mkOption {
      type = lib.types.nullOr lib.types.path;
      default = null;
      description = "Directory of skills linked into the global Antigravity skills folder.";
    };
  };

  config = lib.mkIf cfg.enable {
    # NOTE: T3 gives each Antigravity instance its own config folder, but every one symlinks mcp_config.json and skills back to this global folder.
    home.file.".gemini/config/mcp_config.json".text = builtins.toJSON {
      mcpServers = lib.mapAttrs (_: server: {
        inherit (server) command;
        args = server.args or [ ];
      }) config.programs.mcp.servers;
    };
    home.file.".gemini/config/skills" = lib.mkIf (cfg.skills != null) {
      source = cfg.skills;
    };
  };
}
