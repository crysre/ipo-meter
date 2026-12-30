// Keep the private Vercel scheduled function independent of the static UI.
export default {
  output: "export",
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  devIndicators: false,
  poweredByHeader: false,
};
