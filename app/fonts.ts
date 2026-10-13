import { Bricolage_Grotesque, Geist } from "next/font/google";

// One definition per font, shared by the root layout and global-error,
// which renders its own document and so has to load the fonts itself.
const geist = Geist({
  subsets: ["latin"],
  variable: "--font-geist",
  display: "swap",
});

const bricolage = Bricolage_Grotesque({
  subsets: ["latin"],
  axes: ["opsz"],
  variable: "--font-bricolage",
  display: "swap",
});

export const fontVariables = `${geist.variable} ${bricolage.variable}`;
