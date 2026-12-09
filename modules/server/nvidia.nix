{ config, lib, ... }:

{
  options.my.nvidia.enable = lib.mkEnableOption "the NVIDIA GPU driver";

  config = lib.mkIf config.my.nvidia.enable {
    services.xserver.videoDrivers = [ "nvidia" ];

    hardware.nvidia = {
      open = true;
      nvidiaSettings = false;
      package = config.boot.kernelPackages.nvidiaPackages.stable;
      modesetting.enable = true;
    };
  };
}
