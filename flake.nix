{
  description = "AFFiNE web bundle with the dots database properties";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      system = "x86_64-linux";
      pkgs = nixpkgs.legacyPackages.${system};
      inherit (pkgs) lib;

      # The server image this bundle is layered over has the same version.
      version = "0.27.4";
      nodejs = pkgs.nodejs_22;
      yarn-berry = pkgs.yarn-berry_4.override { inherit nodejs; };
      rev = self.rev or self.dirtyRev or "0000000000000000000000000000000000000000";

      yarnOfflineCache = pkgs.stdenvNoCC.mkDerivation {
        name = "affine-yarn-offline-cache";
        src = self;
        nativeBuildInputs = [
          yarn-berry
          pkgs.cacert
          pkgs.git
          pkgs.writableTmpDirAsHomeHook
        ];
        env.CI = "1";
        buildPhase =
          let
            supportedArchitectures = builtins.toJSON {
              os = [ "linux" ];
              cpu = [ "x64" ];
              libc = [ "glibc" ];
            };
          in
          ''
            runHook preBuild

            mkdir -p $out/cache
            yarn config set enableTelemetry false
            yarn config set cacheFolder $out/cache
            yarn config set enableGlobalCache false
            yarn config set supportedArchitectures --json '${supportedArchitectures}'
            yarn install --immutable --mode=skip-build
            cp yarn.lock $out/yarn.lock

            runHook postBuild
          '';
        dontInstall = true;
        dontFixup = true;
        outputHashMode = "recursive";
        outputHash = "sha256-B7NLUNg8/JD4TT+POfg2qlA0IALRnOodojB7o/UKRxo=";
      };

      web = pkgs.stdenv.mkDerivation {
        pname = "affine-web";
        inherit version;
        src = self;

        nativeBuildInputs = [
          nodejs
          yarn-berry
          pkgs.jq
          pkgs.writableTmpDirAsHomeHook
        ];

        env = {
          # The desktop and mobile apps run the stock bundle, which cannot
          # render this branch's columns and views; never offer them.
          AFFINE_OPEN_IN_APP = "false";
          BUILD_TYPE = "stable";
          CI = "1";
          GITHUB_SHA = rev;
          HUSKY = "0";
          NODE_OPTIONS = "--max-old-space-size=8192";
        };

        # The server workspace is not part of the web bundle; its postinstall
        # (prisma generate) would download engines. Keep only a package.json
        # so the lockfile check still passes.
        postPatch = ''
          server_package_json="$(jq 'del(.scripts.postinstall)' packages/backend/server/package.json)"
          rm -rf packages/backend/server/{.*,*}
          echo "$server_package_json" > packages/backend/server/package.json
        '';

        configurePhase = ''
          runHook preConfigure

          yarn config set enableTelemetry false
          yarn config set enableGlobalCache false
          yarn config set cacheFolder ${yarnOfflineCache}/cache
          # Third party install scripts (electron, prisma, sentry) download
          # binaries the web bundle does not use. Of the workspace postinstall
          # scripts only the templates one produces files the bundle imports.
          yarn install --immutable --mode=skip-build
          yarn workspace @affine/templates build

          jq '.version = "${version}"' packages/frontend/apps/web/package.json > web-package.json
          mv web-package.json packages/frontend/apps/web/package.json

          runHook postConfigure
        '';

        buildPhase = ''
          runHook preBuild
          yarn affine @affine/web build
          runHook postBuild
        '';

        installPhase = ''
          runHook preInstall
          cp -r packages/frontend/apps/web/dist $out
          runHook postInstall
        '';

        passthru = { inherit yarnOfflineCache; };

        meta = {
          description = "AFFiNE web bundle with relation database properties";
          homepage = "https://github.com/xav-ie/AFFiNE";
          license = lib.licenses.mit;
          platforms = [ system ];
        };
      };
    in
    {
      packages.${system} = {
        inherit web;
        default = web;
      };
    };
}
