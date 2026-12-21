import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock("@/components/MediaPicker", () => ({
  default: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));

const PROJECT = {
  id: "proj-1",
  name: "Demo Project",
  updatedAt: Date.now(),
  clipCount: 1,
};

const listProjects = vi.hoisted(() => vi.fn());
const listTrash = vi.hoisted(() => vi.fn());
const trashProject = vi.hoisted(() => vi.fn(async () => true));
const duplicateProject = vi.hoisted(() => vi.fn(async () => "proj-copy"));
const restoreTrash = vi.hoisted(() => vi.fn(async () => true));
const deleteTrashForever = vi.hoisted(() => vi.fn(async () => true));
const renameProject = vi.hoisted(() => vi.fn(async () => true));
const loadProject = vi.hoisted(() => vi.fn(async () => true));

vi.mock("@/context/MediaContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/context/MediaContext")>();
  return {
    ...actual,
    useMedia: () => ({
      listProjects,
      listTrash,
      trashProject,
      restoreTrash,
      deleteTrashForever,
      duplicateProject,
      renameProject,
      loadProject,
      newProject: vi.fn(),
      projectId: "other-project",
      media: [],
      clips: [],
    }),
  };
});

describe("ProjectsScreen", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("vireon:lang", "en");
    vi.clearAllMocks();
    listProjects.mockResolvedValue([PROJECT]);
    listTrash.mockResolvedValue([]);
  });

  it("lists projects and supports duplicate and move-to-trash from the card menu", async () => {
    const ProjectsScreen = (await import("@/components/ProjectsScreen")).default;
    render(<ProjectsScreen onStartEditor={() => {}} />);

    await waitFor(() => expect(screen.getByText("Demo Project")).toBeInTheDocument());

    fireEvent.click(screen.getByTitle("Options"));
    fireEvent.click(screen.getByText("Duplicate"));
    await waitFor(() => expect(duplicateProject).toHaveBeenCalledWith("proj-1"));

    fireEvent.click(screen.getByTitle("Options"));
    fireEvent.click(screen.getByText("Delete"));
    await waitFor(() => expect(trashProject).toHaveBeenCalledWith("proj-1"));
  });

  it("shows the trash view with restore and delete-forever actions", async () => {
    listTrash.mockResolvedValue([
      { id: "trash-1", name: "Old Project", updatedAt: Date.now(), trashedAt: Date.now() },
    ]);
    const ProjectsScreen = (await import("@/components/ProjectsScreen")).default;
    render(<ProjectsScreen onStartEditor={() => {}} />);

    await waitFor(() => expect(screen.getByText("Demo Project")).toBeInTheDocument());
    fireEvent.click(screen.getByText("Trash"));

    await waitFor(() => expect(screen.getByText("Old Project")).toBeInTheDocument());
    const restoreBtn = screen.getByTitle("Restore");
    fireEvent.click(restoreBtn);
    await waitFor(() => expect(restoreTrash).toHaveBeenCalledWith("trash-1"));

    fireEvent.click(screen.getByTitle("Delete forever"));
    await waitFor(() => expect(deleteTrashForever).toHaveBeenCalledWith("trash-1"));
  });
});
