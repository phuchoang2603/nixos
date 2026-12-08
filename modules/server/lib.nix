rec {
  nfsServer = "10.69.1.102";
  appdata = "/mnt/storage/container";
  media = "/mnt/storage/media";
  secrets = "/run/agenix";
  domain = "home.phuchoang.sbs";
  tz = "America/New_York";
  proxyNetwork = "proxy";
  applyTrackerSocket = "/run/apply-tracker/api.sock";
}
