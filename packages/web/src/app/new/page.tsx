"use client";

import { LayoutGrid, List, Loader2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { StackFlowCanvas } from "@/components/stack-builder/canvas/StackFlowCanvas";
import { cn } from "@/lib/utils";

import { StackBuilderProvider, useStackBuilder } from "./StackBuilderProvider";
import { StackCanvas } from "./StackCanvas";
import { StackHeader } from "./StackHeader";
import { StackModals } from "./StackModals";
import { StackPreview } from "./StackPreview";

export default function NewStackPage() {
	return (
		<Suspense
			fallback={
				<div className="flex min-h-screen items-center justify-center bg-background">
					<Loader2 className="h-8 w-8 animate-spin text-primary" />
				</div>
			}
		>
			<StackBuilderProvider>
				<NewStackPageInner />
			</StackBuilderProvider>
		</Suspense>
	);
}

type View = "canvas" | "list";

/** Canvas by default on wide screens, the list elsewhere; `?view=` keeps the choice in the URL. */
function useView(): [View, (v: View) => void] {
	const params = useSearchParams();
	const router = useRouter();
	const fromUrl = params.get("view");
	const [view, setViewState] = useState<View>(fromUrl === "list" ? "list" : "canvas");
	useEffect(() => {
		if (!fromUrl && !window.matchMedia("(min-width: 1024px)").matches) setViewState("list");
	}, [fromUrl]);
	const setView = (v: View) => {
		setViewState(v);
		const next = new URLSearchParams(params.toString());
		next.set("view", v);
		router.replace(`?${next.toString()}`, { scroll: false });
	};
	return [view, setView];
}

function ViewSwitch({ view, onChange }: { view: View; onChange: (v: View) => void }) {
	const options = [
		{ id: "canvas" as const, label: "Canvas", Icon: LayoutGrid },
		{ id: "list" as const, label: "List", Icon: List },
	];
	return (
		<div className="flex items-center justify-end border-b border-border px-4 py-1.5">
			<fieldset className="inline-flex rounded-md border border-border p-0.5">
				<legend className="sr-only">Builder view</legend>
				{options.map(({ id, label, Icon }) => (
					<button
						key={id}
						type="button"
						aria-pressed={view === id}
						onClick={() => onChange(id)}
						className={cn(
							"flex items-center gap-1.5 rounded px-2.5 py-1 text-xs transition-colors",
							view === id
								? "bg-primary/10 font-medium text-primary"
								: "text-muted-foreground hover:text-foreground",
						)}
					>
						<Icon className="h-3.5 w-3.5" aria-hidden />
						{label}
					</button>
				))}
			</fieldset>
		</div>
	);
}

function NewStackPageInner() {
	const { isLoadingStack } = useStackBuilder();
	const [view, setView] = useView();

	return (
		<div className="flex min-h-screen flex-col relative">
			{/* Loading overlay when hydrating a saved stack */}
			{isLoadingStack && (
				<div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm">
					<div className="flex flex-col items-center gap-3">
						<Loader2 className="h-8 w-8 animate-spin text-primary" />
						<p className="text-sm text-muted-foreground">Loading saved stack…</p>
					</div>
				</div>
			)}

			<StackHeader />
			<ViewSwitch view={view} onChange={setView} />

			{view === "canvas" ? (
				<StackFlowCanvas />
			) : (
				<div className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col lg:flex-row">
					<StackCanvas />
					<StackPreview />
				</div>
			)}

			<StackModals />
		</div>
	);
}
