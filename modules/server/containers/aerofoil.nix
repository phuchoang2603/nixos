{ lab, ... }:

let
  data = "${lab.appdata}/aerofoil";
in
{
  systemd.tmpfiles.rules = [
    "d ${data} 0755 root root -"
    "d ${data}/config 0755 root root -"
    "d ${data}/data 0755 root root -"
  ];

  virtualisation.oci-containers.containers.aerofoil = lab.mkContainer {
    image = "luketanti/aerofoil:latest";
    volumes = [
      "${lab.iso}/Switch:/games:rw"
      "${lab.media}/downloads/torrents/aerofoil:/data/downloads/torrents/aerofoil:rw"
      "${data}/config:/app/config:rw"
      "${data}/data:/app/data:rw"
    ];
    environmentFiles = [ "${lab.secrets}/aerofoil.env" ];
    environment = {
      PUID = "1000";
      PGID = "1000";
      AEROFOIL_TRUST_PROXY_HEADERS = "true";
      AEROFOIL_TRUSTED_PROXIES = "172.16.0.0/12";
    };
    traefik = {
      name = "aerofoil";
      port = 8465;
    };
  };
}
