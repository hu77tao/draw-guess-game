import { useEffect, useMemo, useState } from "react";

function splitWords(value) {
  return [...new Set(value.split(/[\n,，、]+/).map((item) => item.trim()).filter(Boolean))];
}

function getCategoryWordCount(difficultyMap) {
  return Object.values(difficultyMap || {}).reduce((total, items) => total + items.length, 0);
}

function cloneLibrary(wordCategories) {
  return JSON.parse(JSON.stringify(wordCategories || {}));
}

function AdminWordPanel({ serverUrl, exitHref }) {
  const [wordCategories, setWordCategories] = useState({});
  const [selectedCategory, setSelectedCategory] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("正在加载词库...");

  async function loadWordLibrary(preferredCategory = "") {
    setLoading(true);
    try {
      const response = await fetch(`${serverUrl}/api/admin/words`);
      const payload = await response.json();
      if (!response.ok || !payload.ok) {
        throw new Error(payload.message || "词库加载失败");
      }

      setWordCategories(payload.wordCategories || {});
      const categoryNames = Object.keys(payload.wordCategories || {});
      setSelectedCategory((current) => {
        if (preferredCategory && categoryNames.includes(preferredCategory)) {
          return preferredCategory;
        }
        if (current && categoryNames.includes(current)) {
          return current;
        }
        return categoryNames[0] || "";
      });
      setNotice(`词库已加载：${payload.stats?.categoryCount || categoryNames.length} 个分类，${payload.stats?.totalWordCount || 0} 个词。`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "词库加载失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadWordLibrary();
  }, []);

  const categoryNames = useMemo(() => Object.keys(wordCategories), [wordCategories]);
  const currentCategory = selectedCategory || categoryNames[0] || "";
  const difficultyMap = wordCategories[currentCategory] || {};
  const difficultyNames = Object.keys(difficultyMap);
  const totalWordCount = useMemo(
    () => Object.values(wordCategories).reduce((total, difficulties) => total + getCategoryWordCount(difficulties), 0),
    [wordCategories]
  );

  function updateCurrentCategory(mutator) {
    setWordCategories((current) => {
      const next = cloneLibrary(current);
      if (!next[currentCategory]) {
        return current;
      }
      mutator(next[currentCategory], next);
      return next;
    });
  }

  function handleAddCategory() {
    const nextCategoryName = window.prompt("请输入新分类名称");
    const normalizedName = String(nextCategoryName || "").trim();
    if (!normalizedName) {
      return;
    }

    if (wordCategories[normalizedName]) {
      setNotice("这个分类已经存在了。");
      return;
    }

    setWordCategories((current) => ({
      ...cloneLibrary(current),
      [normalizedName]: {
        "简单": []
      }
    }));
    setSelectedCategory(normalizedName);
    setNotice(`已新增分类：${normalizedName}`);
  }

  function handleRenameCategory() {
    if (!currentCategory) {
      return;
    }

    const nextCategoryName = window.prompt("请输入新的分类名称", currentCategory);
    const normalizedName = String(nextCategoryName || "").trim();
    if (!normalizedName || normalizedName === currentCategory) {
      return;
    }

    if (wordCategories[normalizedName]) {
      setNotice("已经有同名分类了。");
      return;
    }

    setWordCategories((current) => {
      const next = cloneLibrary(current);
      next[normalizedName] = next[currentCategory];
      delete next[currentCategory];
      return next;
    });
    setSelectedCategory(normalizedName);
    setNotice(`分类已重命名为：${normalizedName}`);
  }

  function handleDeleteCategory() {
    if (!currentCategory) {
      return;
    }

    const confirmed = window.confirm(`确定删除分类“${currentCategory}”吗？`);
    if (!confirmed) {
      return;
    }

    setWordCategories((current) => {
      const next = cloneLibrary(current);
      delete next[currentCategory];
      const nextCategoryNames = Object.keys(next);
      setSelectedCategory(nextCategoryNames[0] || "");
      return next;
    });
    setNotice(`已删除分类：${currentCategory}`);
  }

  function handleAddDifficulty() {
    if (!currentCategory) {
      return;
    }

    const nextDifficultyName = window.prompt("请输入新难度名称，例如：简单 / 中等 / 困难 / 极难");
    const normalizedName = String(nextDifficultyName || "").trim();
    if (!normalizedName) {
      return;
    }

    if (difficultyMap[normalizedName]) {
      setNotice("这个难度已经存在了。");
      return;
    }

    updateCurrentCategory((category) => {
      category[normalizedName] = [];
    });
    setNotice(`已新增难度：${normalizedName}`);
  }

  function handleRenameDifficulty(difficultyName) {
    const nextDifficultyName = window.prompt("请输入新的难度名称", difficultyName);
    const normalizedName = String(nextDifficultyName || "").trim();
    if (!normalizedName || normalizedName === difficultyName) {
      return;
    }

    if (difficultyMap[normalizedName]) {
      setNotice("已经有同名难度了。");
      return;
    }

    updateCurrentCategory((category) => {
      category[normalizedName] = category[difficultyName];
      delete category[difficultyName];
    });
    setNotice(`难度已重命名为：${normalizedName}`);
  }

  function handleDeleteDifficulty(difficultyName) {
    const confirmed = window.confirm(`确定删除难度“${difficultyName}”吗？`);
    if (!confirmed) {
      return;
    }

    updateCurrentCategory((category) => {
      delete category[difficultyName];
    });
    setNotice(`已删除难度：${difficultyName}`);
  }

  function handleWordsChange(difficultyName, value) {
    const nextWords = splitWords(value);
    updateCurrentCategory((category) => {
      category[difficultyName] = nextWords;
    });
  }

  async function handleSave() {
    setSaving(true);
    try {
      const response = await fetch(`${serverUrl}/api/admin/words`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ wordCategories })
      });
      const payload = await response.json();
      if (!response.ok || !payload.ok) {
        throw new Error(payload.message || "词库保存失败");
      }

      setWordCategories(payload.wordCategories || {});
      setNotice(payload.message || "词库保存成功");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "词库保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="page admin-page">
      <div className="admin-shell">
        <header className="admin-header">
          <div>
            <h1>词库后台</h1>
            <p className="subtitle">直接编辑分类、难度和词条。保存后新回合会立刻使用最新词库。</p>
          </div>
          <div className="admin-header-actions">
            <a className="link-button" href={exitHref}>
              返回游戏
            </a>
            <button className="start-button" type="button" onClick={handleSave} disabled={saving || loading}>
              {saving ? "保存中..." : "保存词库"}
            </button>
          </div>
        </header>

        <section className="admin-summary">
          <div className="summary-card">
            <strong>分类数</strong>
            <span>{categoryNames.length}</span>
          </div>
          <div className="summary-card">
            <strong>词条数</strong>
            <span>{totalWordCount}</span>
          </div>
          <div className="summary-card summary-notice">
            <strong>状态</strong>
            <span>{notice}</span>
          </div>
        </section>

        <div className="admin-layout">
          <aside className="admin-sidebar">
            <div className="admin-sidebar-head">
              <h3>分类</h3>
              <button type="button" className="tool-button" onClick={handleAddCategory}>
                新增分类
              </button>
            </div>
            <div className="admin-category-list">
              {categoryNames.map((categoryName) => (
                <button
                  key={categoryName}
                  type="button"
                  className={categoryName === currentCategory ? "admin-category-item active" : "admin-category-item"}
                  onClick={() => setSelectedCategory(categoryName)}
                >
                  <span>{categoryName}</span>
                  <small>{getCategoryWordCount(wordCategories[categoryName])} 词</small>
                </button>
              ))}
              {categoryNames.length === 0 && <div className="empty-message">还没有分类，请先新增一个。</div>}
            </div>
          </aside>

          <main className="admin-editor">
            {currentCategory ? (
              <>
                <div className="admin-editor-head">
                  <div>
                    <h2>{currentCategory}</h2>
                    <p className="tip">支持用换行、英文逗号、中文逗号或顿号批量分隔词条。</p>
                  </div>
                  <div className="action-group">
                    <button type="button" className="ghost-button" onClick={handleRenameCategory}>
                      重命名分类
                    </button>
                    <button type="button" className="ghost-button" onClick={handleDeleteCategory}>
                      删除分类
                    </button>
                    <button type="button" className="tool-button" onClick={handleAddDifficulty}>
                      新增难度
                    </button>
                  </div>
                </div>

                <div className="difficulty-grid">
                  {difficultyNames.map((difficultyName) => (
                    <section key={difficultyName} className="difficulty-card">
                      <div className="difficulty-card-head">
                        <div>
                          <h3>{difficultyName}</h3>
                          <p className="tip">当前 {difficultyMap[difficultyName]?.length || 0} 个词</p>
                        </div>
                        <div className="action-group">
                          <button type="button" className="ghost-button" onClick={() => handleRenameDifficulty(difficultyName)}>
                            重命名
                          </button>
                          <button type="button" className="ghost-button" onClick={() => handleDeleteDifficulty(difficultyName)}>
                            删除
                          </button>
                        </div>
                      </div>
                      <textarea
                        className="word-editor"
                        value={(difficultyMap[difficultyName] || []).join("\n")}
                        onChange={(event) => handleWordsChange(difficultyName, event.target.value)}
                        placeholder="每行一个词，或用逗号批量粘贴"
                        rows={12}
                      />
                    </section>
                  ))}
                  {difficultyNames.length === 0 && <div className="empty-message">这个分类还没有难度，先新增一个难度吧。</div>}
                </div>
              </>
            ) : (
              <div className="empty-editor">
                <h2>还没有可编辑的分类</h2>
                <p className="tip">先点左侧“新增分类”，就可以开始管理词库了。</p>
              </div>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}

export default AdminWordPanel;

