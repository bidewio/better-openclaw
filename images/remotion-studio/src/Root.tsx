import { AbsoluteFill, Composition, interpolate, useCurrentFrame } from "remotion";

/** A starting point: replace with your own compositions (mount ./src over /app/src). */
const Title: React.FC<{ text: string }> = ({ text }) => {
	const frame = useCurrentFrame();
	const opacity = interpolate(frame, [0, 30], [0, 1], { extrapolateRight: "clamp" });
	return (
		<AbsoluteFill style={{ backgroundColor: "#0f172a", justifyContent: "center", alignItems: "center" }}>
			<h1 style={{ color: "white", fontFamily: "sans-serif", fontSize: 96, opacity }}>{text}</h1>
		</AbsoluteFill>
	);
};

export const Root: React.FC = () => (
	<Composition
		id="Title"
		component={Title}
		durationInFrames={90}
		fps={30}
		width={1920}
		height={1080}
		defaultProps={{ text: "Hello from OpenClaw" }}
	/>
);
