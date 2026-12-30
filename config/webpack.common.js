"use strict";

const CopyWebpackPlugin = require("copy-webpack-plugin");
const TerserPlugin = require("terser-webpack-plugin");
const CssMinimizerPlugin = require("css-minimizer-webpack-plugin");
const MiniCssExtractPlugin = require("mini-css-extract-plugin");
const { VueLoaderPlugin } = require("vue-loader");
const { DefinePlugin } = require("webpack");
const PATHS = require("./paths");
const ComponentsPlugin = require("unplugin-vue-components/webpack");
const AutoImportPlugin = require("unplugin-auto-import/webpack");
const VueRouterPlugin = require("vue-router/unplugin").default.webpack;

const common = {
  entry: require("./entry"),
  output: {
    path: PATHS.build,
    filename: "[name].js",
  },
  optimization: {
    minimizer: [
      new TerserPlugin({
        terserOptions: {
          compress: {
            drop_console: true,
          },
        },
      }),
      new CssMinimizerPlugin(),
    ],
  },
  stats: {
    all: false,
    errors: true,
    builtAt: true,
  },
  resolve: {
    alias: {
      vue$: "vue/dist/vue.esm-bundler.js",
    },
  },
  module: {
    rules: [
      {
        test: /\.vue$/,
        loader: "vue-loader",
      },
      {
        test: /\.(woff|woff2|eot|ttf|svg)$/,
        type: "asset",
        parser: { dataUrlCondition: { maxSize: 25000 } },
      },
      {
        test: /\.css$/,
        use: [
          {
            loader: MiniCssExtractPlugin.loader,
            options: {
              publicPath: "",
            },
          },
          "css-loader",
        ],
      },
      {
        test: /\.(png|jpe?g|gif)$/i,
        type: "asset/resource",
        generator: { filename: "images/[name][ext]" },
      },
    ],
  },
  plugins: [
    new VueLoaderPlugin(),
    // vuetify reads this without checking that process exists
    new DefinePlugin({ "process.env.VITE_LOGGER_ENABLED": "undefined" }),
    new CopyWebpackPlugin({
      patterns: [
        {
          from: "**/*",
          context: "public",
          filter: (resourcePath) => {
            const excludeList = ["compressed.tracemonkey-pldi-09.pdf", ".md", ".map"];
            return !excludeList.some((excludeItem) => resourcePath.includes(excludeItem));
          },
        },
      ],
    }),
    new MiniCssExtractPlugin({
      filename: "[name].css",
    }),
    ComponentsPlugin({}),
    AutoImportPlugin({
      include: [
        /\.vue$/,
        /\.vue\?vue/,
      ],
      imports: ["vue", "vue-router"],
    }),
    VueRouterPlugin({}),
    new DefinePlugin({
      __VUE_OPTIONS_API__: JSON.stringify(true),
      __VUE_PROD_DEVTOOLS__: JSON.stringify(false),
    }),
  ],
};

module.exports = common;
