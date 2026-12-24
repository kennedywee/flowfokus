import type { Schemas } from "@flowfokus/api";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Icon, type IconName } from "@/components/ui/icon";
import { describeNode, type Graph, layoutGraph, MAX_STEPS, type Node, NODE_HEIGHT, NODE_WIDTH, type Spot, STEP_LABEL, type StepKind } from "./graph";

const NODE_ICON: Record<Node["kind"], IconName> = {
  trigger: "activity",
  condition: "filter",
  send_email: "send",
  wait: "length",
  add_entry: "display",
};
const KINDS = Object.keys(STEP_LABEL) as StepKind[];

const showMiddle = (element: HTMLDivElement | null) => {
  if (element) element.scrollLeft = (element.scrollWidth - element.clientWidth) / 2;
};

export function Canvas({
  graph,
  objects,
  problems,
  disabled,
  onOpen,
  onAdd,
}: {
  graph: Graph;
  objects: readonly Schemas["ObjectDefinition"][];
  problems: ReadonlyMap<string, readonly string[]>;
  disabled: boolean;
  onOpen: (id: string) => void;
  onAdd: (spot: Spot, kind: StepKind) => void;
}) {
  const { width, height, items, lines, tags } = layoutGraph(graph);
  return (
    <div className="flow" ref={showMiddle} role="group" aria-label="Steps">
      <div className="flow__inner" style={{ width, height }}>
        <svg className="flow__lines" width={width} height={height} aria-hidden="true" focusable="false">
          {lines.map((path) => (
            <path key={path} d={path} />
          ))}
        </svg>
        {tags.map(({ branch, x, y }) => (
          <span key={`${branch}-${x}-${y}`} className="flow__tag" style={{ left: x, top: y }} aria-hidden="true">
            {branch === "yes" ? "Yes" : "No"}
          </span>
        ))}
        {items.map((item) =>
          item.kind === "node" ? (
            <FlowNode
              key={item.node.id}
              node={item.node}
              objects={objects}
              problem={problems.get(item.node.id)?.join(" ")}
              disabled={disabled}
              style={{ left: item.x - NODE_WIDTH / 2, top: item.y, width: NODE_WIDTH, height: NODE_HEIGHT }}
              onOpen={() => onOpen(item.node.id)}
            />
          ) : (
            <DropdownMenu key={`${item.spot.from}-${item.spot.branch ?? "next"}`}>
              <DropdownMenuTrigger
                className="flow__add"
                style={{ left: item.x, top: item.y }}
                disabled={disabled || graph.nodes.length >= MAX_STEPS}
                aria-label={`Add a step after ${describeNode(item.after, objects).title}${item.spot.branch ? `, ${item.spot.branch}` : ""}`}
              >
                <Icon name="plus" size={14} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center">
                {KINDS.map((kind) => (
                  <DropdownMenuItem key={kind} onClick={() => onAdd(item.spot, kind)}>
                    <Icon name={NODE_ICON[kind]} />
                    {STEP_LABEL[kind]}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ),
        )}
      </div>
    </div>
  );
}

function FlowNode({
  node,
  objects,
  problem,
  disabled,
  style,
  onOpen,
}: {
  node: Node;
  objects: readonly Schemas["ObjectDefinition"][];
  problem: string | undefined;
  disabled: boolean;
  style: React.CSSProperties;
  onOpen: () => void;
}) {
  const { title, detail } = describeNode(node, objects);
  return (
    <button type="button" className="flow__node" data-kind={node.kind} data-invalid={problem ? true : undefined} style={style} disabled={disabled} onClick={onOpen}>
      <span className="flow__icon">
        <Icon name={NODE_ICON[node.kind]} />
      </span>
      <span className="flow__text">
        <span className="flow__title">{title}</span>
        <span className="flow__detail">{problem ?? detail}</span>
      </span>
    </button>
  );
}
