import type { Viewport } from "next";
import { Barlow, Big_Shoulders_Stencil } from "next/font/google";
import { LandingPage } from "@/components/landing/landing-page";

// Variable with an optical-size axis: headlines get the display cut, small labels the text cut.
const stencil = Big_Shoulders_Stencil({
	subsets: ["latin"],
	axes: ["opsz"],
	// No metric data exists for this family yet; skip the size-adjusted fallback.
	adjustFontFallback: false,
	display: "swap",
	variable: "--font-stencil",
});

const barlow = Barlow({
	subsets: ["latin"],
	weight: ["400", "500", "600"],
	display: "swap",
	variable: "--font-barlow",
});

/** The browser chrome takes the steel of the yard. */
export const viewport: Viewport = { themeColor: "#173542" };

export default function HomePage() {
	return (
		<div className={`${stencil.variable} ${barlow.variable}`}>
			<LandingPage />
		</div>
	);
}
