"use strict";

const { merge } = require("webpack-merge");
const common = require("./webpack.common.js");
const ExtReloader = require("webpack-ext-reloader");

module.exports = (env, argv) => {
  console.log(argv.mode);
  return merge(
    {
      mode: argv.mode || "production",
      plugins: [
        argv.mode == "development"
          ? new ExtReloader({
              port: 9090,
              reloadPage: true,
              entries: {
                contentScript: "contentScript",
                background: "background",
              },
            })
          : false,
      ].filter(Boolean),
      devtool: argv.mode == "development" ? "source-map" : false,
    },
    common
  );
};
