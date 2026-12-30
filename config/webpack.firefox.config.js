const CopyWebpackPlugin = require('copy-webpack-plugin');
const { merge } = require("webpack-merge");
const common = require("./webpack.common.js");

module.exports = (env, argv) => {
    console.log(argv.mode);

    return merge({
        mode: argv.mode,
        plugins: [
            new CopyWebpackPlugin({ patterns: [
                // runs before the common copy, which skips existing files
                { from: 'public/manifest.firefox.json', to: 'manifest.json' }
            ] })
        ],
    },common);
};
