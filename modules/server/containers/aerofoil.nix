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
      "${data}/config:/app/config:rw"
      "${data}/data:/app/data:rw"
    ];
    environment = {
      PUID = "1000";
      PGID = "1000";
    };
    traefik = {
      name = "aerofoil";
      port = 8465;
    };
  };
}
