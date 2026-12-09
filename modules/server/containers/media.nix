{ lab, lib, ... }:

let
  mkApp =
    {
      name,
      port,
      image ? "lscr.io/linuxserver/${name}:latest",
      dataAccess ? "rw",
      environment ? { },
      environmentFiles ? [ ],
      ports ? [ ],
    }:
    {
      systemd.tmpfiles.rules = [ "d ${lab.appdata}/${name} 0755 root root -" ];

      virtualisation.oci-containers.containers.${name} = lab.mkContainer {
        inherit image ports environmentFiles;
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
        environmentFiles = [ "${lab.secrets}/radarr.env" ];
      }
      {
        name = "sonarr";
        port = 8989;
        environmentFiles = [ "${lab.secrets}/sonarr.env" ];
      }
      {
        name = "chaptarr";
        port = 8789;
        image = "chaptarr/chaptarr:latest";
      }
    ]
    ++ [
      {
        networking.firewall = {
          allowedTCPPorts = [ 6881 ];
          allowedUDPPorts = [ 6881 ];
        };
      }
      {
        virtualisation.oci-containers.containers.flaresolverr = lab.mkContainer {
          image = "ghcr.io/flaresolverr/flaresolverr:latest";
          environment.LOG_LEVEL = "info";
          extraOptions = [ "--memory=1g" ];
        };
      }
    ]
  );
}
