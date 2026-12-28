using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace DeLong.Web.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddMessengerChatbot : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "messenger_conversations",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    page_id = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    psid = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    property_id = table.Column<Guid>(type: "uuid", nullable: true),
                    draft_token = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    pending_text = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    last_inbound_mid = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    last_user_message_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    bot_paused_until_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    pause_reason = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: true),
                    last_staff_alert_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    quota_date = table.Column<DateOnly>(type: "date", nullable: true),
                    quota_count = table.Column<int>(type: "integer", nullable: false),
                    created_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    updated_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("p_k_messenger_conversations", x => x.id);
                    table.ForeignKey(
                        name: "f_k_messenger_conversations_properties_property_id",
                        column: x => x.property_id,
                        principalTable: "properties",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                });

            migrationBuilder.CreateTable(
                name: "property_messenger_settings",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    property_id = table.Column<Guid>(type: "uuid", nullable: false),
                    enabled = table.Column<bool>(type: "boolean", nullable: false),
                    page_id = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    app_id = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    app_secret_protected = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: false),
                    page_access_token_protected = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: false),
                    verify_token = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    pause_hours = table.Column<int>(type: "integer", nullable: false),
                    welcome_text = table.Column<string>(type: "character varying(600)", maxLength: 600, nullable: false),
                    created_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    updated_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("p_k_property_messenger_settings", x => x.id);
                    table.ForeignKey(
                        name: "f_k_property_messenger_settings_properties_property_id",
                        column: x => x.property_id,
                        principalTable: "properties",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "i_x_messenger_conversations_bot_paused_until_utc",
                table: "messenger_conversations",
                column: "bot_paused_until_utc");

            migrationBuilder.CreateIndex(
                name: "i_x_messenger_conversations_page_id_psid",
                table: "messenger_conversations",
                columns: new[] { "page_id", "psid" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "i_x_messenger_conversations_property_id",
                table: "messenger_conversations",
                column: "property_id");

            migrationBuilder.CreateIndex(
                name: "i_x_property_messenger_settings_page_id",
                table: "property_messenger_settings",
                column: "page_id");

            migrationBuilder.CreateIndex(
                name: "i_x_property_messenger_settings_property_id",
                table: "property_messenger_settings",
                column: "property_id",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "messenger_conversations");

            migrationBuilder.DropTable(
                name: "property_messenger_settings");
        }
    }
}
