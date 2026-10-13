import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Realti",
    short_name: "Realti",
    start_url: "/",
    display: "standalone",
    background_color: "#f4f5f3",
    theme_color: "#f4f5f3",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/apple-icon.png", sizes: "180x180", type: "image/png" },
    ],
  };
}
