{ lib, pkgs, ... }:

{
  imports = [
    ./traefik.nix
    ./vaultwarden.nix
    ./karakeep.nix
    ./media.nix
    ./aerofoil.nix
    ./cloudflared.nix
    ./cliproxyapi.nix
    ./apply-browser.nix
    ./apply-tracker.nix
  ];

  _module.args.lab = import ./lab.nix { inherit lib pkgs; };
}
