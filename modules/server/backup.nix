{
  config,
  lib,
  pkgs,
  ...
}:

let
  inherit (import ./lib.nix) nfsServer appdata backup;
  sqlite = "${pkgs.sqlite}/bin/sqlite3";
  snapshotDb = db: "${sqlite} ${db} \".backup '${db}.bak'\"";
  requiredDbs = map (db: "${appdata}/${db}") [
    "vaultwarden/data/db.sqlite3"
    "karakeep/data/db.db"
  ];
  mediaDbs = map (db: "${appdata}/${db}") [
    "jellyfin/data/jellyfin.db"
    "radarr/radarr.db"
    "sonarr/sonarr.db"
    "lidarr/lidarr.db"
    "prowlarr/prowlarr.db"
  ];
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
      "${appdata}/jellyfin/cache"
      "${appdata}/jellyfin/metadata"
      "${appdata}/jellyfin/log"
      "${appdata}/*/MediaCover"
    ];
    # NOTE: restic reads the live SQLite files while the apps run, so each database also gets a
    # consistent .bak copy beside it first. Restore the databases from those copies. The media
    # databases only exist once their app has started, so a missing one is skipped.
    backupPrepareCommand = lib.concatStringsSep "\n" (
      map snapshotDb requiredDbs ++ map (db: "[ ! -f ${db} ] || ${snapshotDb db}") mediaDbs
    );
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
