interface Env {
  DB: D1Database;
}

// PATCH /toggle-camera  → { id, is_active?, name?, description?, lat?, lng?, youtube_url? }
export const onRequestPatch: PagesFunction<Env> = async (context) => {
  const { request, env } = context;
  try {
    const body = await request.json() as {
      id: number;
      is_active?: number;
      name?: string;
      description?: string | null;
      lat?: number;
      lng?: number;
      youtube_url?: string;
    };

    const id = Number(body?.id);
    if (!Number.isFinite(id) || id <= 0) {
      return new Response(JSON.stringify({ error: 'Valid camera id is required' }), {
        status: 400, headers: { 'Content-Type': 'application/json' },
      });
    }

    const sets: string[] = [];
    const params: unknown[] = [];

    if (body.is_active !== undefined) {
      sets.push('is_active = ?');
      params.push(body.is_active ? 1 : 0);
    }
    if (body.name !== undefined) {
      const name = String(body.name).trim();
      if (!name) {
        return new Response(JSON.stringify({ error: 'Camera name cannot be empty' }), {
          status: 400, headers: { 'Content-Type': 'application/json' },
        });
      }
      sets.push('name = ?');
      params.push(name);
    }
    if (body.description !== undefined) {
      const desc = body.description === null ? null : String(body.description).trim() || null;
      sets.push('description = ?');
      params.push(desc);
    }
    if (body.lat !== undefined) {
      const lat = Number(body.lat);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
        return new Response(JSON.stringify({ error: 'lat must be a valid number' }), {
          status: 400, headers: { 'Content-Type': 'application/json' },
        });
      }
      sets.push('lat = ?');
      params.push(lat);
    }
    if (body.lng !== undefined) {
      const lng = Number(body.lng);
      if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
        return new Response(JSON.stringify({ error: 'lng must be a valid number' }), {
          status: 400, headers: { 'Content-Type': 'application/json' },
        });
      }
      sets.push('lng = ?');
      params.push(lng);
    }
    if (body.youtube_url !== undefined) {
      const ytUrl = String(body.youtube_url).trim();
      if (!ytUrl || !/^https?:\/\//i.test(ytUrl)) {
        return new Response(JSON.stringify({ error: 'youtube_url must be a valid http/https URL' }), {
          status: 400, headers: { 'Content-Type': 'application/json' },
        });
      }
      sets.push('youtube_url = ?');
      params.push(ytUrl);
    }

    if (sets.length === 0) {
      return new Response(JSON.stringify({ error: 'No fields provided to update' }), {
        status: 400, headers: { 'Content-Type': 'application/json' },
      });
    }

    params.push(id);
    await env.DB.prepare(`UPDATE live_cameras SET ${sets.join(', ')} WHERE id = ?`)
      .bind(...params)
      .run();
    return new Response(JSON.stringify({ success: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error(err);
    return new Response(JSON.stringify({ error: 'Update failed' }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    });
  }
};

// DELETE /toggle-camera?id=X  → hard-delete the row
export const onRequestDelete: PagesFunction<Env> = async (context) => {
  const { request, env } = context;
  const id = new URL(request.url).searchParams.get('id');
  if (!id) {
    return new Response(JSON.stringify({ error: 'Missing id' }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    });
  }
  try {
    await env.DB.prepare(`DELETE FROM live_cameras WHERE id = ?`).bind(id).run();
    return new Response(JSON.stringify({ success: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error(err);
    return new Response(JSON.stringify({ error: 'Delete failed' }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    });
  }
};
