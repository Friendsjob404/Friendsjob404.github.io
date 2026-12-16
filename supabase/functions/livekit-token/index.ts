
import { createClient } from "npm:@supabase/supabase-js@2";
import { AccessToken } from "npm:livekit-server-sdk@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return json({ error: "ورود لازم است." }, 401);
    }

    const token = authHeader.slice(7);
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey =
      Deno.env.get("SUPABASE_ANON_KEY") ??
      Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });

    const { data: userData, error: userError } =
      await userClient.auth.getUser();

    if (userError || !userData.user) {
      return json({ error: "نشست کاربری معتبر نیست." }, 401);
    }

    const user = userData.user;
    const admin = createClient(supabaseUrl, serviceKey);

    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("student_id, full_name, role")
      .eq("id", user.id)
      .single();

    if (profileError || !profile) {
      return json({ error: "پروفایل پیدا نشد." }, 403);
    }

    const body = await req.json();
    const classId = body.class_id;

    if (typeof classId !== "string" || !classId) {
      return json({ error: "شناسه کلاس ارسال نشده است." }, 400);
    }

    const { data: classData, error: classError } = await admin
      .from("classes")
      .select("id, owner_id")
      .eq("id", classId)
      .single();

    if (classError || !classData) {
      return json({ error: "کلاس پیدا نشد." }, 404);
    }

    const isOwner = classData.owner_id === user.id;

    if (!isOwner) {
      const { data: membership, error: memberError } = await admin
        .from("class_members")
        .select("class_id")
        .eq("class_id", classId)
        .eq("student_id", profile.student_id)
        .maybeSingle();

      if (memberError || !membership) {
        return json({ error: "شما به این کلاس دسترسی ندارید." }, 403);
      }
    }

    const livekitUrl = Deno.env.get("LIVEKIT_URL");
    const livekitKey = Deno.env.get("LIVEKIT_API_KEY");
    const livekitSecret = Deno.env.get("LIVEKIT_API_SECRET");

    if (!livekitUrl || !livekitKey || !livekitSecret) {
      return json({ error: "تنظیمات LiveKit کامل نیست." }, 500);
    }

    const roomName = `class-${classId}`;

    const accessToken = new AccessToken(livekitKey, livekitSecret, {
      identity: user.id,
      name: profile.full_name || profile.student_id,
      ttl: "2h",
    });

    accessToken.addGrant({
      roomJoin: true,
      room: roomName,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });

    const jwt = await accessToken.toJwt();

    return json({
      token: jwt,
      server_url: livekitUrl,
      room_name: roomName,
    });
  } catch (error) {
    return json({
      error: error instanceof Error ? error.message : "خطای ناشناخته",
    }, 500);
  }
});
