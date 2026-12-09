rec {
  nfsServer = "10.69.1.102";
  appdata = "/var/lib/appdata";
  media = "/mnt/storage/media";
  iso = "/mnt/storage/iso";
  backup = "/mnt/storage/backup";
  secrets = "/run/agenix";
  domain = "home.phuchoang.sbs";
  tz = "America/New_York";
  proxyNetwork = "proxy";
  applyTrackerSocket = "/run/apply-tracker/api.sock";
}
