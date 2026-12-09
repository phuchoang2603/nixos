{ ... }:

let
  inherit (import ./lib.nix) nfsServer media iso;
  mkNfs = path: {
    device = "${nfsServer}:${path}";
    fsType = "nfs";
    options = [
      "nofail"
      "x-systemd.automount"
    ];
  };
in
{
  fileSystems = {
    ${media} = mkNfs media;
    ${iso} = mkNfs iso;
  };
}
