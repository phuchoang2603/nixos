{ ... }:

let
  inherit (import ./lib.nix) nfsServer media iso;
  mkNfs = path: options: {
    device = "${nfsServer}:${path}";
    fsType = "nfs";
    options = [
      "nofail"
      "x-systemd.automount"
    ]
    ++ options;
  };
in
{
  fileSystems = {
    ${media} = mkNfs media [ ];
    ${iso} = mkNfs iso [ "ro" ];
  };
}
