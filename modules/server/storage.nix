{ ... }:

let
  inherit (import ./lib.nix) nfsServer media;
in
{
  fileSystems.${media} = {
    device = "${nfsServer}:${media}";
    fsType = "nfs";
    options = [
      "nofail"
      "x-systemd.automount"
    ];
  };
}
