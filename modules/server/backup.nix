{ config, pkgs, ... }:

let
  inherit (import ./lib.nix) nfsServer appdata backup;
  sqlite = "${pkgs.sqlite}/bin/sqlite3";
in
{
  fileSystems.${backup} = {
    device = "${nfsServer}:${backup}";
    fsType = "nfs";
    options = [
      "nofail"
      "x-systemd.automount"
    ];
  };

  systemd.services.restic-backups-appdata.unitConfig.RequiresMountsFor = [ backup ];

  services.restic.backups.appdata = {
    repository = "${backup}/restic";
    passwordFile = config.age.secrets."restic.password".path;
    initialize = true;
    paths = [ appdata ];
    exclude = [
      "${appdata}/karakeep/meili_data"
      "${appdata}/cliproxyapi/logs"
    ];
    # NOTE: restic reads the live SQLite files while the apps run, so each database also gets a
    # consistent .bak copy beside it first. Restore the databases from those copies.
    backupPrepareCommand = ''
      ${sqlite} ${appdata}/vaultwarden/data/db.sqlite3 ".backup '${appdata}/vaultwarden/data/db.sqlite3.bak'"
      ${sqlite} ${appdata}/karakeep/data/db.db ".backup '${appdata}/karakeep/data/db.db.bak'"
    '';
    pruneOpts = [
      "--keep-daily 7"
      "--keep-weekly 5"
      "--keep-monthly 12"
    ];
    timerConfig = {
      OnCalendar = "03:00";
      Persistent = true;
    };
  };
}
