module.exports = function (api) {
  api.cache(true);
  return {
    // babel-preset-expo carries the React Native, React Compiler and expo-router transforms.
    presets: ['babel-preset-expo'],
  };
};
