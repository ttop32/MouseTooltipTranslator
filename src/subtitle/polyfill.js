// @mswjs/interceptors needs these; Chrome < 120 and Firefox < 121 lack them,
// and there every caption request of the site would fail
Promise.withResolvers ??= function () {
  var resolvers = {};
  resolvers.promise = new this((resolve, reject) => {
    Object.assign(resolvers, { resolve, reject });
  });
  return resolvers;
};

URL.canParse ??= (url, base) => {
  try {
    return Boolean(new URL(url, base));
  } catch (error) {
    return false;
  }
};
