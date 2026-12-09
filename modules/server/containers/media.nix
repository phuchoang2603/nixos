{ lab, lib, ... }:

let
  mkApp =
    {
      name,
      port,
      dataAccess ? "rw",
      environment ? { },
      ports ? [ ],
    }:
    {
      systemd.tmpfiles.rules = [ "d ${lab.appdata}/${name} 0755 root root -" ];

      virtualisation.oci-containers.containers.${name} = lab.mkContainer {
        image = "lscr.io/linuxserver/${name}:latest";
        inherit ports;
        volumes = [
          "${lab.appdata}/${name}:/config:rw"
        ]
        ++ lib.optional (dataAccess != null) "${lab.media}:/data:${dataAccess}";
        environment = {
          PUID = "1000";
          PGID = "1000";
        }
        // environment;
        traefik = { inherit name port; };
      };
    };
in
{
  config = lib.mkMerge (
    map mkApp [
      {
        name = "jellyfin";
        port = 8096;
        dataAccess = "ro";
      }
      {
        name = "qbittorrent";
        port = 8080;
        environment = {
          WEBUI_PORT = "8080";
          TORRENTING_PORT = "6881";
        };
        ports = [
          "6881:6881"
          "6881:6881/udp"
        ];
      }
      {
        name = "prowlarr";
        port = 9696;
        dataAccess = null;
      }
      {
        name = "radarr";
        port = 7878;
      }
      {
        name = "sonarr";
        port = 8989;
      }
      {
        name = "lidarr";
        port = 8686;
      }
    ]
    ++ [
      {
        networking.firewall = {
          allowedTCPPorts = [ 6881 ];
          allowedUDPPorts = [ 6881 ];
        };
      }
    ]
  );
}
