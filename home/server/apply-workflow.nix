{ config, lib, ... }:

let
  inherit (import ../../modules/server/lib.nix) applyTrackerSocket;

  workflows = ./t3-workflows;
  moduleFiles = builtins.attrNames (builtins.readDir (workflows + "/apply"));
  workflowHash = builtins.substring 0 12 (
    builtins.hashString "sha256" (
      lib.concatMapStrings (file: builtins.hashFile "sha256" (workflows + "/apply/${file}")) moduleFiles
      + builtins.hashFile "sha256" (workflows + "/apply.ts")
    )
  );
  workflowModules = "${config.home.homeDirectory}/.t3/workflows/apply-${workflowHash}";
in
{
  systemd.user.services.t3code.Service.Environment = [ "APPLY_TRACKER_SOCKET=${applyTrackerSocket}" ];

  # NOTE: T3 watches the directory inode. Keep it in place when Home Manager replaces a workflow link.
  home.file.".t3/workflows/.keep".text = "";

  # NOTE: T3 caches modules by path and ignores folders, so the workflow and its helper folder both take a content hash and the entry imports the helpers by absolute path.
  home.file.".t3/workflows/apply-${workflowHash}.ts".text =
    builtins.replaceStrings [ "\"./apply/" ] [ "\"${workflowModules}/" ] (builtins.readFile (workflows + "/apply.ts"));
  home.file.".t3/workflows/apply-${workflowHash}".source = workflows + "/apply";
}
