{ pkgs, ... }:

{
  programs = {
    ghostty = {
      enable = true;
      package = if pkgs.stdenv.hostPlatform.isDarwin then pkgs.ghostty-bin else pkgs.ghostty;
      settings = {
        # Window settings
        confirm-close-surface = false;
        window-decoration = false;
        window-padding-x = 10;
        window-padding-y = 10;

        # Keybind
        keybind = [
          "ctrl+enter=unbind"
        ];
      };
    };
  };
}
