{
  lab,
  pkgs,
  user,
  ...
}:

let
  inherit (import ../lib.nix) applyTrackerSocket;
  data = "${lab.appdata}/apply-tracker";
  socketDir = builtins.dirOf applyTrackerSocket;
  build = lab.mkImage {
    name = "apply-tracker";
    dockerfile = ./apply-tracker/Dockerfile;
    context = ./apply-tracker;
  };
  tracker = pkgs.writeShellApplication {
    name = "tracker";
    runtimeInputs = [
      pkgs.curl
      pkgs.jq
    ];
    text = ''
      call() {
        curl -sS --fail-with-body --unix-socket ${applyTrackerSocket} "http://tracker/tools$1" "''${@:2}"
      }

      if [[ $# -eq 0 ]]; then
        call "" | jq -r '.[] | "\(.name) \(.input)\n    \(.description)"'
        exit 0
      fi

      payload=''${2:-}
      [[ -n $payload ]] || payload='{}'
      if ! response=$(call "/$1" --data "$payload"); then
        jq -r '.error // .' <<<"$response" >&2
        exit 1
      fi
      jq '.result' <<<"$response"
    '';
  };
in
{
  systemd.tmpfiles.rules = [
    "d ${data} 0755 root root -"
    "d ${socketDir} 0700 ${user} users -"
  ];

  systemd.services.apply-tracker-image = build.service;

  environment.systemPackages = [ tracker ];

  virtualisation.oci-containers.containers.apply-tracker = lab.mkContainer {
    inherit (build) image;
    pull = "never";
    volumes = [
      "${data}:/data:rw"
      "${socketDir}:${socketDir}:rw"
    ];
    environment = {
      DB_PATH = "/data/tracker.db";
      API_SOCKET = applyTrackerSocket;
      WEB_PORT = "8791";
    };
    # NOTE: the dashboard on this port can queue, requeue and close jobs without authentication, so expose it only through an Access-protected route.
    traefik = {
      name = "apply";
      port = 8791;
    };
  };
}
