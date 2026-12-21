using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace DeLong.Web.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddVoucherAllBranches : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "applies_to_all_branches",
                table: "vouchers",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.CreateIndex(
                name: "i_x_vouchers_normalized_code",
                table: "vouchers",
                column: "normalized_code",
                filter: "applies_to_all_branches");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "i_x_vouchers_normalized_code",
                table: "vouchers");

            migrationBuilder.DropColumn(
                name: "applies_to_all_branches",
                table: "vouchers");
        }
    }
}
